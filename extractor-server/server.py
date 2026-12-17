#!/usr/bin/env python3
"""ClipsMe yt-dlp + FFmpeg Extractor Server.

Provides /health, /info, /captions, and /download endpoints with CORS headers.
Supports trimmed MP4 streaming (with optional 9:16 / 1:1 crop) when ffmpeg is
installed, plus optional proxy (e.g. Cloudflare WARP socks5h://127.0.0.1:1080)
and cookies.txt for YouTube bot-check mitigation.
"""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs, urlencode
from urllib.request import Request, urlopen
from urllib.error import HTTPError
import hmac
import math
import secrets
import threading
import importlib.util
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from collections import defaultdict

HOST = os.environ.get("HOST", "127.0.0.1")
PORT = int(os.environ.get("PORT", "8787"))
API_KEY = os.environ.get("EXTRACTOR_API_KEY", "").strip()
COOKIES_FILE = os.environ.get("YTDLP_COOKIES_FILE", "").strip()
RUNTIME_COOKIES_FILE = os.path.join(tempfile.gettempdir(), "clipsme_yt_cookies.txt")
PROXY_URL = os.environ.get("YTDLP_PROXY", "").strip()
ALLOWED_ORIGIN = os.environ.get("ALLOWED_ORIGIN", "*")
RATE_LIMIT_PER_MIN = int(os.environ.get("RATE_LIMIT_PER_MIN", "120"))
MAX_ACTIVE_REQUESTS = max(1, int(os.environ.get("MAX_ACTIVE_REQUESTS", "4")))
MAX_CLIP_SECONDS = max(1, int(os.environ.get("MAX_CLIP_SECONDS", "900")))
MAX_OUTPUT_BYTES = max(1, int(os.environ.get("MAX_OUTPUT_BYTES", str(256 * 1024 * 1024))))
YOUTUBE_API_KEY = os.environ.get("YOUTUBE_API_KEY", "").strip()
YOUTUBE_REFERER = os.environ.get("YOUTUBE_REFERER", "https://ahmedfarazrajpoot.github.io/clipsme/").strip()
LAST_DOWNLOAD_STATUS = "—"
ALLOWED_YT_ENDPOINTS = {"videos", "channels", "playlistItems", "search"}
ALLOWED_HOSTS = {
    "www.youtube.com", "youtube.com", "youtu.be", "m.youtube.com",
    "www.tiktok.com", "tiktok.com", "vm.tiktok.com",
    "www.instagram.com", "instagram.com",
    "www.facebook.com", "facebook.com", "fb.watch",
    "x.com", "twitter.com", "www.twitch.tv", "twitch.tv",
    "vimeo.com", "www.vimeo.com",
}

_rate_buckets = defaultdict(list)
_rate_lock = threading.Lock()


class ExtractorHTTPServer(ThreadingHTTPServer):
    def __init__(self, address, handler):
        super().__init__(address, handler)
        self.request_slots = threading.BoundedSemaphore(MAX_ACTIVE_REQUESTS)

    def get_request(self):
        connection, address = super().get_request()
        connection.settimeout(20)
        return connection, address

    def process_request(self, request, client_address):
        if not self.request_slots.acquire(blocking=False):
            try:
                # Read the beginning of the request before closing so Windows can deliver the 503.
                request.settimeout(0.2)
                request.recv(4096)
                request.sendall(b"HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\nRetry-After: 5\r\nContent-Length: 0\r\n\r\n")
            except OSError:
                pass
            finally:
                self.shutdown_request(request)
            return
        try:
            super().process_request(request, client_address)
        except BaseException:
            self.request_slots.release()
            raise

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            self.request_slots.release()


def _accept_request(ip, now):
    with _rate_lock:
        if ip not in _rate_buckets and len(_rate_buckets) >= 1000:
            for key, times in list(_rate_buckets.items()):
                if not times or now-times[-1] >= 60:
                    del _rate_buckets[key]
            if len(_rate_buckets) >= 1000:
                return False
        bucket = [t for t in _rate_buckets[ip] if now-t < 60]
        if len(bucket) >= RATE_LIMIT_PER_MIN:
            return False
        _rate_buckets[ip] = bucket + [now]
        return True


def _ytdlp_cmd_prefix():
    # Use the same environment as the installed yt-dlp[default] dependencies.
    if importlib.util.find_spec("yt_dlp") is not None:
        return [sys.executable, "-m", "yt_dlp"]
    return [shutil.which("yt-dlp") or "yt-dlp"]


def _has_ytdlp() -> bool:
    return bool(shutil.which("yt-dlp") or importlib.util.find_spec("yt_dlp") is not None)


def _ffmpeg_bin():
    return shutil.which("ffmpeg")


def _active_cookies_file():
    if COOKIES_FILE and os.path.isfile(COOKIES_FILE) and os.path.getsize(COOKIES_FILE) > 10:
        return COOKIES_FILE
    if os.path.isfile(RUNTIME_COOKIES_FILE) and os.path.getsize(RUNTIME_COOKIES_FILE) > 10:
        return RUNTIME_COOKIES_FILE
    return ""


def _base_cmd():
    cmd = _ytdlp_cmd_prefix() + [
        "--ignore-config", "--no-playlist", "--no-warnings", "--no-progress",
        "--sleep-requests", "1",
        "--retries", "3",
    ]
    if shutil.which("node"):
        cmd.extend(["--js-runtimes", "node"])
    ck = _active_cookies_file()
    if ck:
        cmd.extend(["--cookies", ck, "--match-filters", "availability=public",
                    "--match-filters", "availability=unlisted"])
    if PROXY_URL:
        cmd.extend(["--proxy", PROXY_URL])
    return cmd


def _clip_filter(ratio, fx):
    """Crop around the selected subject, then render an exact Full HD frame."""
    width, height = {"9:16": (1080, 1920), "1:1": (1080, 1080)}.get(ratio, (1920, 1080))
    return (
        f"crop='max(2,trunc(min(iw,ih*{width}/{height})/2)*2)':"
        f"'max(2,trunc(min(ih,iw*{height}/{width})/2)*2)':"
        f"'max(0,min(iw-ow,round({fx:.3f}*iw-ow/2)))':(ih-oh)/2,"
        f"scale={width}:{height}:flags=lanczos,setsar=1,format=yuv420p"
    )


def _valid_http_url(u: str) -> bool:
    try:
        parsed = urlparse(u)
        return parsed.scheme in ("http", "https") and parsed.username is None and parsed.port in (None,80,443) and parsed.hostname in ALLOWED_HOSTS
    except Exception:
        return False


def _safe_content_length(headers, max_bytes: int):
    raw = str(headers.get("Content-Length") or "0").strip()
    if not raw.isdigit():
        return None
    val = int(raw)
    return val if 0 < val <= max_bytes else None


def _looks_like_video_file(path: str) -> bool:
    try:
        with open(path, "rb") as f:
            head = f.read(64)
    except OSError:
        return False
    if len(head) < 12:
        return False
    if head[4:8] == b"ftyp" or head[:4] in (b"\x1a\x45\xdf\xa3", b"RIFF", b"OggS", b"\x30\x26\xb2\x75"):
        return True
    if head[:3] == b"FLV" or (head[0] == 0x47 and len(head) >= 188):
        return True
    ffmpeg = _ffmpeg_bin()
    if ffmpeg:
        try:
            r = subprocess.run([ffmpeg, "-v", "error", "-protocol_whitelist", "file", "-i", path], capture_output=True, text=True, timeout=6)
            if "Video:" in (r.stderr or "") or "Audio:" in (r.stderr or ""):
                return True
        except Exception:
            pass
    return False


def _prune_upload_dir(up_dir: str, max_mb: int = 1024):
    now = time.time()
    try:
        entries = []
        for f in os.listdir(up_dir):
            p = os.path.join(up_dir, f)
            try:
                st = os.stat(p)
            except OSError:
                continue
            if os.path.isfile(p):
                if f.endswith(".tmp") and now - st.st_mtime > 1800:
                    try:
                        os.remove(p)
                    except OSError:
                        pass
                else:
                    entries.append((p, st.st_mtime, st.st_size))
    except FileNotFoundError:
        return
    total = sum(sz for _, _, sz in entries)
    limit = max_mb * 1024 * 1024
    for p, _, sz in sorted(entries, key=lambda x: x[1]):
        if total <= limit:
            break
        try:
            os.remove(p)
            total -= sz
        except OSError:
            pass


def _parse_vtt(vtt_text: str):
    lines = []
    ts_re = re.compile(r"(\d{1,2}:)?(\d{2}):(\d{2})[.,](\d{3})\s*-->")
    cur_sec = None
    buf = []

    def flush():
        if cur_sec is not None and buf:
            clean = re.sub(r"<[^>]+>", "", " ".join(buf))
            clean = re.sub(r"\s+", " ", clean).strip()
            if clean and (not lines or lines[-1]["text"] != clean):
                lines.append({"t": cur_sec, "text": clean})

    for raw in vtt_text.splitlines():
        s = raw.strip()
        m = ts_re.search(s)
        if m:
            flush()
            buf = []
            h = int(m.group(1)[:-1]) if m.group(1) else 0
            mi = int(m.group(2))
            sec = int(m.group(3))
            cur_sec = h * 3600 + mi * 60 + sec
        elif not s:
            flush()
            buf = []
            cur_sec = None
        elif cur_sec is not None and not s.isdigit():
            buf.append(s)
    flush()
    return lines


class ExtractorHandler(BaseHTTPRequestHandler):
    server_version = "ClipsMeExtractor/1.1"

    def log_request(self, code="-", size="-"):
        path = self.path.partition("?")[0]
        route = path if path in {"/health", "/readiness", "/yt-api", "/upload", "/clip", "/info", "/captions", "/download", "/cookies"} else "[other]"
        method = self.command if self.command in {"GET", "POST", "DELETE", "OPTIONS", "HEAD"} else "[other]"
        self.log_message("%s %s %s", method, route, code)

    def log_error(self, _format, *args):
        self.log_message("HTTP request rejected")

    def end_headers(self):
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        super().end_headers()

    def _cors_headers(self):
        self.send_header("Access-Control-Allow-Origin", getattr(self, "allowed_origin", ALLOWED_ORIGIN))
        self.send_header("Vary", "Origin")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, X-API-Key")
        self.send_header("Access-Control-Expose-Headers", "Content-Disposition, Content-Length, X-ClipsMe-Trimmed")

    def _json(self, code: int, payload: dict):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self._cors_headers()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _send_mp4_file(self, path: str, filename: str):
        size = os.path.getsize(path)
        if size >= MAX_OUTPUT_BYTES:
            return self._json(413, {"error": "media exceeds the output limit"})
        self.send_response(200)
        self._cors_headers()
        self.send_header("Content-Type", "video/mp4")
        self.send_header("Content-Length", str(size))
        self.send_header("Content-Disposition", f'attachment; filename="{filename}"')
        self.send_header("Cache-Control", "private, no-store")
        self.send_header("X-ClipsMe-Trimmed", "1" if filename == "clipsme-clip.mp4" else "0")
        self.end_headers()
        try:
            with open(path, "rb") as f:
                while True:
                    chunk = f.read(65536)
                    if not chunk:
                        break
                    self.wfile.write(chunk)
        except (BrokenPipeError, ConnectionAbortedError, ConnectionResetError):
            pass

    def _check_auth_and_rate(self) -> bool:
        if API_KEY:
            got = self.headers.get("X-API-Key", "").strip()
            if not hmac.compare_digest(got.encode(), API_KEY.encode()):
                self._json(401, {"error": "unauthorized"})
                return False
        if not _accept_request(self.client_address[0], time.monotonic()):
            self._json(429, {"error": "rate limit exceeded"})
            return False
        return True

    def _is_local_request(self):
        origin = self.headers.get("Origin")
        port = self.server.server_address[1]
        return (self.client_address[0] in ("127.0.0.1","::1")
                and self.server.server_address[0] in ("127.0.0.1","::1")
                and self.headers.get("Host") in (f"127.0.0.1:{port}", f"localhost:{port}")
                and origin in (None,f"http://127.0.0.1:{port}",f"http://localhost:{port}"))

    def _can_change_cookies(self):
        return bool(API_KEY) or self._is_local_request()

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors_headers()
        self.end_headers()

    def do_DELETE(self):
        parsed = urlparse(self.path)
        if not self._check_auth_and_rate():
            return
        if parsed.path == "/cookies" and not self._can_change_cookies():
            return self._json(403, {"error":"Use local settings or an authenticated server"})
        if parsed.path != "/cookies":
            self._json(404, {"error": "not found"})
            return
        try:
            if os.path.exists(RUNTIME_COOKIES_FILE):
                os.remove(RUNTIME_COOKIES_FILE)
        except OSError:
            pass
        saved = bool(_active_cookies_file())
        self._json(200, {"ok": True, "cookiesSaved": saved, "cookies_saved": saved})

    def do_POST(self):
        parsed = urlparse(self.path)
        if not self._check_auth_and_rate():
            return
        if parsed.path == "/upload":
            if not self._is_local_request():
                return self._json(403, {"error": "source uploads require the PC helper"})
            length = _safe_content_length(self.headers, 157286400)
            if length is None:
                self._json(400, {"error": "invalid upload size (max 150MB)"})
                return
            up_dir = os.path.join(tempfile.gettempdir(), "clipsme_uploads_private")
            os.makedirs(up_dir, mode=0o700, exist_ok=True)
            remaining = length
            fd, tmp_path = tempfile.mkstemp(prefix="up_", suffix=".tmp", dir=up_dir)
            try:
                with os.fdopen(fd, "wb") as wf:
                    while remaining > 0:
                        chunk = self.rfile.read(min(65536, remaining))
                        if not chunk:
                            self._json(400, {"error": "incomplete upload stream"})
                            return
                        wf.write(chunk)
                        remaining -= len(chunk)
                if not _looks_like_video_file(tmp_path):
                    self._json(400, {"error": "valid video file required"})
                    return
                filename = secrets.token_hex(16) + ".mp4"
                out = os.path.join(up_dir, filename)
                os.replace(tmp_path, out)
                _prune_upload_dir(up_dir)
                self._json(200, {"ok": True, "file": filename, "bytes": length})
            finally:
                if os.path.exists(tmp_path):
                    try:
                        os.remove(tmp_path)
                    except OSError:
                        pass
            return
        if parsed.path == "/cookies" and not self._can_change_cookies():
            return self._json(403, {"error":"Use local settings or an authenticated server"})
        if parsed.path != "/cookies":
            self._json(404, {"error": "not found"})
            return
        length = _safe_content_length(self.headers, 524288)
        if length is None:
            self._json(400, {"error": "invalid payload size"})
            return
        try:
            body = self.rfile.read(length).decode("utf-8", "ignore")
            data = json.loads(body) if body.strip().startswith("{") else {"cookies": body}
        except Exception:
            self._json(400, {"error": "invalid JSON body"})
            return
        if not isinstance(data, dict):
            self._json(400, {"error": "invalid JSON body"})
            return
        if data.get("clear"):
            try:
                if os.path.exists(RUNTIME_COOKIES_FILE):
                    os.remove(RUNTIME_COOKIES_FILE)
            except OSError:
                pass
            saved = bool(_active_cookies_file())
            self._json(200, {"ok": True, "cookiesSaved": saved, "cookies_saved": saved})
            return
        txt = str(data.get("cookies") or "").strip()
        if len(txt) < 16:
            self._json(400, {"error": "paste valid Netscape youtube.com cookies text"})
            return
        with open(RUNTIME_COOKIES_FILE, "w", encoding="utf-8") as cf:
            cf.write(txt + "\n")
        try:
            os.chmod(RUNTIME_COOKIES_FILE, 0o600)
        except OSError:
            pass
        self._json(200, {"ok": True, "cookiesSaved": True, "cookies_saved": True})

    def do_GET(self):
        parsed = urlparse(self.path)
        qs = parse_qs(parsed.query, keep_blank_values=True)

        if parsed.path == "/readiness":
            ready = _has_ytdlp() and bool(_ffmpeg_bin())
            return self._json(200 if ready else 503, {"ok": ready})

        if parsed.path == "/health":
            saved = bool(_active_cookies_file())
            self._json(200, {
                "ok": True,
                "ytdlp": _has_ytdlp(),
                "ffmpeg": bool(_ffmpeg_bin()),
                "ffmpegClip": bool(_ffmpeg_bin()),
                "whisper": importlib.util.find_spec("faster_whisper") is not None or importlib.util.find_spec("whisper") is not None,
                "opencv": importlib.util.find_spec("cv2") is not None,
                "proxy": bool(PROXY_URL),
                "ytApi": bool(YOUTUBE_API_KEY),
                "cookiesSaved": saved,
                "cookies_saved": saved,
                "lastDownload": LAST_DOWNLOAD_STATUS,
            })
            return

        if parsed.path == "/yt-api":
            if not self._check_auth_and_rate():
                return
            endpoint = (qs.get("endpoint") or [""])[0].strip()
            if endpoint not in ALLOWED_YT_ENDPOINTS:
                self._json(400, {"error": {"message": "invalid YouTube endpoint"}})
                return
            if not YOUTUBE_API_KEY:
                self._json(503, {"error": {"message": "API key not connected on server", "errors": [{"reason": "serverKeyMissing"}]}})
                return
            fwd = []
            for k, vals in qs.items():
                if k in ("endpoint", "key"):
                    continue
                for v in vals:
                    fwd.append((k, v))
            fwd.append(("key", YOUTUBE_API_KEY))
            target_yt = f"https://www.googleapis.com/youtube/v3/{endpoint}?{urlencode(fwd)}"
            req = Request(target_yt, headers={"Referer": YOUTUBE_REFERER, "Accept": "application/json"})
            try:
                with urlopen(req, timeout=15) as resp:
                    raw = resp.read(5_000_000)
                    status = resp.status
            except HTTPError as he:
                raw = he.read(1_000_000)
                status = he.code
            except Exception as exc:
                self._json(502, {"error": {"message": "YouTube API request failed"}})
                return
            self.send_response(status)
            self._cors_headers()
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)
            return

        if not self._check_auth_and_rate():
            return

        if parsed.path == "/clip":
            if not self._is_local_request():
                return self._json(403, {"error": "source clipping requires the PC helper"})
            ffmpeg = _ffmpeg_bin()
            fname = (qs.get("file") or [""])[0].strip()
            if not re.fullmatch(r"[0-9a-f]{32}\.mp4", fname):
                self._json(400, {"error": "invalid file id"})
                return
            src_path = os.path.join(tempfile.gettempdir(), "clipsme_uploads_private", fname)
            if not os.path.isfile(src_path) or not ffmpeg:
                self._json(404, {"error": "uploaded file or ffmpeg not found"})
                return
            s_str = (qs.get("start") or [""])[0].strip()
            e_str = (qs.get("end") or [""])[0].strip()
            ratio = (qs.get("ratio") or ["9:16"])[0].strip()
            fx_s = (qs.get("fx") or ["0.5"])[0].strip()
            if not (re.fullmatch(r"\d+(\.\d+)?", s_str) and re.fullmatch(r"\d+(\.\d+)?", e_str) and math.isfinite(float(e_str)) and float(e_str) > float(s_str)):
                self._json(400, {"error": "valid start and end seconds required"})
                return
            start_v, end_v = float(s_str), float(e_str)
            if end_v - start_v > MAX_CLIP_SECONDS:
                return self._json(400, {"error": "clip exceeds the duration limit"})
            fx_v = min(0.95, max(0.05, float(fx_s))) if re.fullmatch(r"0(\.\d+)?|1(\.0+)?", fx_s) else 0.5
            with tempfile.TemporaryDirectory() as tmpdir:
                out_p = os.path.join(tmpdir, "clip.mp4")
                vf = _clip_filter(ratio, fx_v)
                pre = max(0.0, start_v - 1.5)
                fine = max(0.0, start_v - pre)
                ff_cmd = [ffmpeg, "-y", "-v", "error", "-ss", f"{pre:.3f}", "-protocol_whitelist", "file", "-i", src_path, "-ss", f"{fine:.3f}", "-t", f"{end_v - start_v:.3f}", "-vf", vf, "-c:v", "libx264", "-preset", "veryfast", "-crf", "19", "-c:a", "aac", "-fs", str(MAX_OUTPUT_BYTES), "-movflags", "+faststart", out_p]
                try:
                    ff_res = subprocess.run(ff_cmd, capture_output=True, text=True, timeout=180)
                except subprocess.TimeoutExpired:
                    return self._json(504, {"error": "FFmpeg clip timed out"})
                if ff_res.returncode == 0 and os.path.isfile(out_p):
                    self._send_mp4_file(out_p, "clipsme-clip.mp4")
                    return
                self._json(502, {"error": "FFmpeg clip failed"})
            return

        target = (qs.get("url") or [""])[0].strip()
        if not _valid_http_url(target):
            self._json(400, {"error": "valid http(s) url parameter required"})
            return

        if parsed.path == "/info":
            self._handle_info(target)
        elif parsed.path == "/captions":
            lang = re.sub(r"[^a-zA-Z0-9_-]", "", (qs.get("lang") or ["en"])[0]) or "en"
            self._handle_captions(target, lang)
        elif parsed.path == "/download":
            q_str = (qs.get("quality") or ["1080"])[0]
            q = int(q_str) if re.fullmatch(r"[0-9]{3,4}", q_str) else 1080
            start_s = (qs.get("start") or [""])[0].strip()
            end_s = (qs.get("end") or [""])[0].strip()
            ratio = (qs.get("ratio") or [""])[0].strip()
            fx_s = (qs.get("fx") or ["0.5"])[0].strip()
            fx_v = min(0.95, max(0.05, float(fx_s))) if re.fullmatch(r"0(\.\d+)?|1(\.0+)?", fx_s) else 0.5
            stream_mode = (qs.get("stream") or ["1"])[0] == "1"
            start = float(start_s) if re.match(r"^\d+(\.\d+)?$", start_s) else None
            end = float(end_s) if re.match(r"^\d+(\.\d+)?$", end_s) else None
            if ("start" in qs or "end" in qs) and (start is None or end is None or
                    not math.isfinite(start) or not math.isfinite(end) or end <= start):
                return self._json(400, {"error":"valid start and end seconds required"})
            if start is not None and end - start > MAX_CLIP_SECONDS:
                return self._json(400, {"error": "clip exceeds the duration limit"})
            self._handle_download(target, max(144, min(2160, q)), start, end, ratio, stream_mode, fx_v)
        else:
            self._json(404, {"error": "not found"})

    def _handle_info(self, target: str):
        cmd = _base_cmd() + ["--dump-single-json", "--skip-download", target]
        try:
            res = subprocess.run(cmd, capture_output=True, text=True, timeout=25)
            if res.returncode != 0:
                self._json(502, {"error": "metadata extraction failed"})
                return
            info = json.loads(res.stdout)
            dur = int(round(info.get("duration") or 0))
            self._json(200, {
                "id": info.get("id", ""),
                "title": info.get("title", ""),
                "duration": dur,
                "lengthSeconds": dur,
                "heatmap": info.get("heatmap") or [],
                "language": info.get("language") or next(
                    (k[:-5] for k in (info.get("automatic_captions") or {}) if k.endswith("-orig")), ""),
                "sourceHeight": max((f.get("height") or 0 for f in info.get("formats") or []
                                     if f.get("vcodec") != "none"), default=0),
                "thumbnail": info.get("thumbnail", ""),
                "uploader": info.get("uploader", "") or info.get("channel", ""),
                "view_count": int(info.get("view_count") or 0),
            })
        except subprocess.TimeoutExpired:
            self._json(504, {"error": "yt-dlp info timed out"})
        except Exception:
            self._json(500, {"error": "metadata extraction failed"})

    def _handle_captions(self, target: str, lang: str):
        with tempfile.TemporaryDirectory() as tmpdir:
            out_tpl = os.path.join(tmpdir, "sub")
            cmd = _base_cmd() + [
                "--skip-download",
                "--write-subs",
                "--write-auto-subs",
                "--sub-langs",
                f"{lang},en.*",
                "--sub-format",
                "vtt",
                "-o",
                out_tpl,
                target,
            ]
            try:
                subprocess.run(cmd, capture_output=True, text=True, timeout=25)
                vtts = [f for f in os.listdir(tmpdir) if f.endswith(".vtt")]
                if not vtts:
                    self._json(404, {"error": "no captions found", "lines": []})
                    return
                vtts.sort(key=lambda f: (f != f"sub.{lang}.vtt", f))
                vtt_path = os.path.join(tmpdir, vtts[0])
                vtt_text = open(vtt_path, "r", encoding="utf-8", errors="replace").read()
                lines = _parse_vtt(vtt_text)
                self._json(200, {"lang": lang, "lines": lines})
            except subprocess.TimeoutExpired:
                self._json(504, {"error": "caption extraction timed out"})
            except Exception:
                self._json(500, {"error": "caption extraction failed"})

    def _handle_download(self, target: str, quality: int, start, end, ratio: str, stream_mode: bool, fx: float = 0.5):
        ffmpeg = _ffmpeg_bin()
        # If trim range is requested (or stream_mode=1), download & stream MP4 directly with CORS *
        if stream_mode:
            with tempfile.TemporaryDirectory() as tmpdir:
                raw_out = os.path.join(tmpdir, "source.mp4")
                final_out = os.path.join(tmpdir, "clip.mp4")
                fmt = (f"bestvideo[ext=mp4][vcodec^=avc1][height<={quality}]+bestaudio[ext=m4a]/"
                       f"bestvideo[ext=mp4][height<={quality}]+bestaudio[ext=m4a]/best[ext=mp4][height<={quality}]/best")
                cmd = _base_cmd() + ["--max-filesize", str(MAX_OUTPUT_BYTES), "--concurrent-fragments", "4", "-f", fmt, "--merge-output-format", "mp4", "-o", raw_out]
                is_clip = start is not None and end is not None and end > start
                if is_clip and not ffmpeg:
                    self._json(503, {"error": "FFmpeg is required for clip export"})
                    return
                if is_clip:
                    cmd.extend(["--download-sections", f"*{start:.2f}-{end:.2f}",
                                "--downloader-args", "ffmpeg_i:-rw_timeout 20000000"])
                cmd.append(target)
                try:
                    deadline = time.monotonic() + (300 if is_clip else 180)
                    for attempt in range(2):
                        res = subprocess.run(cmd, capture_output=True, text=True,
                                             timeout=max(1, deadline - time.monotonic()))
                        if res.returncode == 0 or not is_clip or attempt or time.monotonic() >= deadline:
                            break
                        if not re.search(r"timed out|connection reset|I/O error|temporarily unavailable", res.stderr or "", re.I):
                            break
                        # Retry the same range with fresh stream URLs, never a partial file.
                        cmd = cmd[:-1] + ["--force-overwrites", "--no-continue", target]
                    src_file = raw_out if os.path.isfile(raw_out) else None
                    if not src_file:
                        # yt-dlp may write .webm/.mkv if merge wasn't needed
                        cands = [os.path.join(tmpdir, f) for f in os.listdir(tmpdir)
                                 if f.endswith((".mp4", ".mkv", ".webm"))]
                        src_file = cands[0] if cands else None
                    if res.returncode != 0 or not src_file:
                        global LAST_DOWNLOAD_STATUS
                        err_txt = (res.stderr or "").strip() or "yt-dlp download failed"
                        if re.search(r"sign in to confirm.*bot", err_txt, re.I):
                            LAST_DOWNLOAD_STATUS = "Bot-check"
                            self._json(502, {"code": "youtube_bot_check", "error": "YouTube bot-check"})
                        else:
                            LAST_DOWNLOAD_STATUS = "Error"
                            self._json(502, {"error": "platform media download failed"})
                        return
                    if os.path.getsize(src_file) > MAX_OUTPUT_BYTES:
                        return self._json(413, {"error": "source media exceeds the output limit"})
                    if is_clip:
                        ff_cmd = [
                            ffmpeg, "-y", "-v", "error", "-protocol_whitelist", "file", "-i", src_file, "-t", f"{end-start:.3f}",
                            "-vf", _clip_filter(ratio or "9:16", fx), "-c:v", "libx264",
                            "-preset", "veryfast", "-crf", "19", "-c:a", "aac", "-b:a", "160k",
                            "-fs", str(MAX_OUTPUT_BYTES), "-movflags", "+faststart", final_out,
                        ]
                        ff_res = subprocess.run(ff_cmd, capture_output=True, text=True, timeout=180)
                        if ff_res.returncode != 0 or not os.path.isfile(final_out):
                            LAST_DOWNLOAD_STATUS = "Error"
                            self._json(502, {"error": "Full HD clip encoding failed"})
                            return
                    LAST_DOWNLOAD_STATUS = "OK"
                    if is_clip:
                        self._send_mp4_file(final_out, "clipsme-clip.mp4")
                    else:
                        self._send_mp4_file(src_file, "clipsme-video.mp4")
                    return
                except (BrokenPipeError, ConnectionAbortedError, ConnectionResetError):
                    return
                except subprocess.TimeoutExpired:
                    LAST_DOWNLOAD_STATUS = "Timed out"
                    self._json(504, {"error": "download timed out"})
                    return
                except Exception:
                    self._json(500, {"error": "media download failed"})
                    return

        fmt = f"best[ext=mp4][height<={quality}]/best[height<={quality}]/best"
        cmd = _base_cmd() + ["-f", fmt, "--get-url", "--get-title", target]
        try:
            res = subprocess.run(cmd, capture_output=True, text=True, timeout=25)
            lines = [ln.strip() for ln in res.stdout.splitlines() if ln.strip()]
            stream_url = next((ln for ln in reversed(lines) if ln.startswith("http")), "")
            title = lines[0] if len(lines) > 1 and not lines[0].startswith("http") else ""
            if res.returncode != 0 or not stream_url:
                self._json(502, {"error": "no direct stream URL resolved"})
                return
            self._json(200, {"url": stream_url, "title": title, "quality": quality})
        except subprocess.TimeoutExpired:
            self._json(504, {"error": "download resolve timed out"})
        except Exception:
            self._json(500, {"error": "media resolution failed"})


if __name__ == "__main__":
    print(f"ClipsMe extractor listening on http://{HOST}:{PORT}")
    ExtractorHTTPServer((HOST, PORT), ExtractorHandler).serve_forever()
