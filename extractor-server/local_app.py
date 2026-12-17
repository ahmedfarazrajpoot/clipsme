"""Serve the ClipsMe page and its extractor together on this PC."""
import mimetypes
from pathlib import Path
import re
import sys
import webbrowser
from urllib.parse import parse_qs, urlparse

import server

ROOT = Path(__file__).resolve().parent.parent
HOST = "127.0.0.1:8787"
ORIGIN = "http://" + HOST
SITE = "https://ahmedfarazrajpoot.github.io"
VERCEL_SITE = "https://clipsme.vercel.app"


class LocalApp(server.ExtractorHandler):
    def _cors_headers(self):
        super()._cors_headers()
        if self.from_site:
            self.send_header("Access-Control-Allow-Private-Network", "true")

    def parse_request(self):
        if not super().parse_request():
            return False
        origin = self.headers.get("Origin")
        url = urlparse(self.path)
        landing = self.command == "GET" and url.path in ("/", "/index.html")
        foreign = (origin and origin != ORIGIN) or self.headers.get("Sec-Fetch-Site") in ("cross-site", "same-site")
        self.from_site = origin in (SITE, VERCEL_SITE)
        self.allowed_origin = origin if self.from_site else ORIGIN
        if self.headers.get("Host") != HOST or (foreign and not landing and not self._site_download(url)):
            self.send_error(403)
            return False
        return True

    def _site_download(self, url):
        # The published client already tries this PC after a cloud failure.
        # Never expose settings, uploads, local sessions or arbitrary URLs.
        if not self.from_site or self.command not in ("GET", "OPTIONS"):
            return False
        if server._active_cookies_file() or server.PROXY_URL or server.API_KEY:
            return False
        if url.path == "/health":
            return True
        query = parse_qs(url.query)
        target = (query.get("url") or [""])[0]
        if not re.fullmatch(r"https://www\.youtube\.com/watch\?v=[a-zA-Z0-9_-]{11}", target):
            return False
        return url.path in ("/info", "/captions") or (url.path == "/download" and query.get("stream") == ["1"])

    def do_GET(self):
        path = urlparse(self.path).path
        if self.from_site and path == "/health":
            return self._json(200, {"ok": server._has_ytdlp(), "ffmpegClip": bool(server._ffmpeg_bin())})
        if path == "/":
            path = "/index.html"
        if not re.fullmatch(r"/(index\.html|manifest\.webmanifest|(?:fonts|assets)/[\w-]+\.(?:css|woff2|webp|png))", path):
            return super().do_GET()
        file = ROOT / path[1:]
        if not file.is_file():
            self.send_error(404)
            return
        data = file.read_bytes()
        self.send_response(200)
        content_type = "application/manifest+json" if file.suffix == ".webmanifest" else mimetypes.guess_type(file)[0]
        self.send_header("Content-Type", content_type or "application/octet-stream")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(data)


if __name__ == "__main__":
    with server.ExtractorHTTPServer(("127.0.0.1", 8787), LocalApp) as app:
        print(f"ClipsMe is running at {ORIGIN}/. Press Ctrl+C to stop.")
        if "--open" in sys.argv:
            webbrowser.open(ORIGIN + "/")
        try:
            app.serve_forever()
        except KeyboardInterrupt:
            pass
