"""Consume leased export jobs and render basic MP4 clips from private storage."""

import json
import math
import os
from pathlib import Path
import shutil
import signal
import subprocess
import tempfile
import threading
import time
from urllib.parse import quote, urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener
from uuid import UUID, uuid4

from server import _clip_filter


MAX_BYTES = 150 * 1024 * 1024
MAX_CLIP_MS = 900_000
BUCKET = "clipsme-media"
MEDIA_FORMATS = "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,mpegts,flv,ogg,asf,mpeg"


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class JobFailed(Exception):
    pass


class LeaseLost(Exception):
    pass


class Supabase:
    def __init__(self, base_url, key):
        parsed = urlsplit(base_url)
        if (parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password
                or parsed.path not in ("", "/") or parsed.query or parsed.fragment or not key):
            raise ValueError("Set a Supabase HTTPS origin and a server-side credential")
        self.base_url = base_url.rstrip("/")
        self.headers = {"apikey": key}
        if key.startswith("ey"):
            self.headers["Authorization"] = "Bearer " + key
        self.opener = build_opener(ProxyHandler({}), NoRedirect())

    def open(self, path, *, method="GET", headers=None, body=None):
        req = Request(self.base_url + path, data=body, method=method, headers=self.headers | (headers or {}))
        return self.opener.open(req, timeout=20)

    def rpc(self, name, params):
        with self.open("/rest/v1/rpc/" + name, method="POST",
                       headers={"Content-Type": "application/json"}, body=json.dumps(params).encode()) as response:
            return json.loads(response.read(1_048_576))

    def one(self, table, columns, **filters):
        query = urlencode({"select": columns, "limit": 1} | {name: "eq." + value for name, value in filters.items()})
        with self.open("/rest/v1/" + table + "?" + query) as response:
            rows = json.loads(response.read(1_048_576))
        if not rows:
            raise JobFailed("record_missing")
        return rows[0]

    def download(self, key, path):
        with self.open(f"/storage/v1/object/authenticated/{BUCKET}/" + quote(key)) as response, path.open("wb") as output:
            remaining = MAX_BYTES
            while chunk := response.read(min(1024 * 1024, remaining + 1)):
                if len(chunk) > remaining:
                    raise JobFailed("source_too_large")
                output.write(chunk)
                remaining -= len(chunk)

    def upload(self, key, path, size):
        with path.open("rb") as body, self.open(f"/storage/v1/object/{BUCKET}/" + quote(key),
                method="POST", body=body, headers={"Content-Type": "video/mp4", "Content-Length": str(size)}):
            pass

    def delete(self, key):
        with self.open(f"/storage/v1/object/{BUCKET}", method="DELETE",
                       headers={"Content-Type": "application/json"}, body=json.dumps({"prefixes": [key]}).encode()):
            pass


def scoped_key(job):
    return {
        "job_workspace": str(UUID(job["workspace_id"])),
        "job_project": str(UUID(job["project_id"])),
        "job_id": str(UUID(job["id"])),
        "job_lease": str(UUID(job["lease_id"])),
    }


def progress(client, lease, percent, stop):
    if stop.is_set() or not client.rpc("update_clipsme_job", lease | {"outcome": "running", "percent_done": percent}):
        raise LeaseLost()


def media_env():
    return {key: os.environ[key] for key in ("PATH", "SYSTEMROOT", "WINDIR", "TEMP", "TMP") if key in os.environ}


def probe(path):
    output = subprocess.check_output(
        ["ffprobe", "-v", "error", "-protocol_whitelist", "file", "-format_whitelist", MEDIA_FORMATS, "-show_entries",
         "format=duration:stream=codec_type", "-of", "json", str(path)],
        env=media_env(), timeout=10, stderr=subprocess.DEVNULL,
    )
    info = json.loads(output)
    if not any(stream.get("codec_type") == "video" for stream in info.get("streams", [])):
        raise JobFailed("no_video_stream")
    seconds = float(info.get("format", {}).get("duration", "nan"))
    if not math.isfinite(seconds) or seconds <= 0 or seconds > 10_800:
        raise JobFailed("invalid_media_duration")
    return round(seconds * 1000)


def encode(source, output, start_ms, end_ms, ratio, focus, heartbeat, stop):
    command = [
        "ffmpeg", "-nostdin", "-v", "error", "-protocol_whitelist", "file", "-format_whitelist", MEDIA_FORMATS,
        "-threads", "2", "-ss", f"{start_ms / 1000:.3f}", "-i", str(source),
        "-t", f"{(end_ms - start_ms) / 1000:.3f}",
        "-map", "0:v:0", "-map", "0:a:0?", "-map_metadata", "-1",
        "-filter_threads", "2", "-vf", _clip_filter(ratio, focus),
        "-c:v", "libx264", "-preset", "veryfast", "-threads", "2",
        "-c:a", "aac", "-fs", str(MAX_BYTES), "-movflags", "+faststart", str(output),
    ]
    deadline = time.monotonic() + 300
    with subprocess.Popen(command, env=media_env(), stdin=subprocess.DEVNULL,
                          stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL) as encoder:
        try:
            while encoder.poll() is None:
                if stop.wait(3):
                    raise LeaseLost()
                if time.monotonic() >= deadline:
                    raise TimeoutError()
                heartbeat()
            if encoder.returncode:
                raise JobFailed("mp4_encoding_failed")
        finally:
            if encoder.poll() is None:
                encoder.kill()
                encoder.wait()


def export(client, job, lease, stop):
    scope = {"workspace_id": lease["job_workspace"], "project_id": lease["job_project"]}
    if not isinstance(job.get("clip_id"), str):
        raise JobFailed("record_missing")
    clip = client.one("clips", "source_id,start_ms,end_ms,settings", **scope, id=str(UUID(job["clip_id"])))
    settings = clip["settings"]
    if settings.keys() - {"ratio", "focus_x"}:
        raise JobFailed("browser_export_required")
    ratio, focus = settings.get("ratio", "9:16"), settings.get("focus_x", 0.5)
    if ratio not in ("9:16", "1:1", "16:9") or type(focus) not in (int, float) or not 0 <= focus <= 1:
        raise JobFailed("invalid_export_settings")
    source_id = str(UUID(clip["source_id"]))
    source = client.one("media_assets", "object_key", **scope, id=source_id, status="ready")
    prefix = scope["workspace_id"] + "/" + scope["project_id"] + "/"
    if source["object_key"] != prefix + source_id:
        raise JobFailed("invalid_storage_key")

    with tempfile.TemporaryDirectory(prefix="clipsme-export-") as scratch:
        input_path = Path(scratch, "source")
        output_path = Path(scratch, "clip.mp4")
        progress(client, lease, 5, stop)
        client.download(source["object_key"], input_path)
        start_ms, end_ms = clip["start_ms"], clip["end_ms"]
        if not 0 <= start_ms < end_ms <= probe(input_path) or end_ms - start_ms > MAX_CLIP_MS:
            raise JobFailed("invalid_clip_range")
        progress(client, lease, 20, stop)
        encode(input_path, output_path, start_ms, end_ms, ratio, focus,
               lambda: progress(client, lease, 20, stop), stop)
        size = output_path.stat().st_size
        if not 0 < size < MAX_BYTES:
            raise JobFailed("output_size_limit")
        duration = probe(output_path)
        if abs(duration - (end_ms - start_ms)) > 300:
            raise JobFailed("output_duration_mismatch")
        progress(client, lease, 90, stop)
        asset_id = str(uuid4())
        output_key = prefix + asset_id
        client.upload(output_key, output_path, size)
        completed = client.rpc("complete_clipsme_export", lease | {
            "asset_id": asset_id, "asset_bytes": size, "asset_duration_ms": duration,
        })
        if not completed:
            client.delete(output_key)
            raise LeaseLost()


def run_job(client, job, stop):
    lease = scoped_key(job)
    try:
        export(client, job, lease, stop)
    except LeaseLost:
        return
    except JobFailed as exc:
        client.rpc("update_clipsme_job", lease | {"outcome": "failed", "error_code": str(exc)})
    except (OSError, subprocess.SubprocessError):
        client.rpc("update_clipsme_job", lease | {"outcome": "retry", "error_code": "worker_io"})
    except (KeyError, ValueError, TypeError):
        client.rpc("update_clipsme_job", lease | {"outcome": "failed", "error_code": "invalid_job_data"})


def main():
    client = Supabase(os.environ.get("SUPABASE_URL", ""), os.environ.get("SUPABASE_WORKER_KEY", ""))
    if not all(shutil.which(tool) for tool in ("ffmpeg", "ffprobe")):
        raise SystemExit("FFmpeg and ffprobe are required")
    stop = threading.Event()
    for signum in (signal.SIGINT, signal.SIGTERM):
        signal.signal(signum, lambda *_: stop.set())
    while not stop.is_set():
        try:
            jobs = client.rpc("claim_clipsme_job", {"lease_seconds": 60, "job_kind": "export"})
            if jobs:
                run_job(client, jobs[0], stop)
            else:
                stop.wait(2)
        except (OSError, ValueError):
            print("Export worker could not reach or process a queue response", flush=True)
            stop.wait(5)


if __name__ == "__main__":
    main()
