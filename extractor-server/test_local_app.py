"""Exercise the local download endpoint without contacting YouTube."""
from http.client import HTTPConnection
import json
import subprocess
import threading
import unittest
from unittest.mock import patch

import local_app
import server


class LocalAppTest(unittest.TestCase):
    path = "/download?stream=1&url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3Dabcdefghijk"

    def setUp(self):
        self.enterContext(patch.multiple(server, API_KEY="", PROXY_URL="", ALLOWED_ORIGIN=local_app.SITE))
        self.enterContext(patch.object(server, "_active_cookies_file", return_value=""))
        self.enterContext(patch.object(server, "_ffmpeg_bin", return_value="ffmpeg"))
        self.enterContext(patch.object(local_app.LocalApp, "log_message"))
        app = self.enterContext(server.ThreadingHTTPServer(("127.0.0.1", 0), local_app.LocalApp))
        self.port = app.server_port
        thread = threading.Thread(target=app.serve_forever, args=(0.05,), daemon=True)
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(app.shutdown)

    def request(self, path, origin=local_app.SITE, method="GET"):
        conn = HTTPConnection("127.0.0.1", self.port, timeout=3)
        self.addCleanup(conn.close)
        conn.request(method, path, headers={"Origin": origin, "Host": local_app.HOST})
        return conn.getresponse()

    def test_bot_check_response_and_runtime(self):
        err = "Sign in to confirm you’re not a bot"
        with patch.object(server.shutil, "which", return_value="node"), patch.object(
            server.subprocess, "run", return_value=subprocess.CompletedProcess([], 1, stderr=err)
        ) as run:
            response = self.request(self.path)
        self.assertEqual(response.status, 502)
        self.assertEqual(response.getheader("Access-Control-Allow-Origin"), local_app.SITE)
        self.assertEqual(json.load(response)["code"], "youtube_bot_check")
        cmd = run.call_args.args[0]
        self.assertEqual(cmd[cmd.index("--js-runtimes") + 1], "node")
        self.assertNotIn("--cookies", cmd)

    def test_restrict_cross_origin_access(self):
        self.assertEqual(self.request("/health").status, 200)
        self.assertEqual(self.request(self.path, "https://other.invalid").status, 403)
        self.assertEqual(self.request("/download?stream=1&url=https://other.invalid").status, 403)
        self.assertEqual(self.request("/cookies", method="POST").status, 403)
        with patch.object(server, "_active_cookies_file", return_value="configured"):
            self.assertEqual(self.request(self.path).status, 403)

    def test_retry_transient_clip_failure_but_stop_on_verification(self):
        with patch.object(server.subprocess, "run", side_effect=[
            subprocess.CompletedProcess([], 1, stderr="Connection timed out"),
            subprocess.CompletedProcess([], 1, stderr="Sign in to confirm you're not a bot"),
        ]) as run:
            response = self.request(self.path + "&start=510&end=576&quality=1080")
        self.assertEqual(response.status, 502)
        self.assertEqual(json.load(response)["code"], "youtube_bot_check")
        self.assertEqual(run.call_count, 2)
        first, retry = run.call_args_list
        for call in (first, retry):
            self.assertIn("*510.00-576.00", call.args[0])
            self.assertIn("ffmpeg_i:-rw_timeout 20000000", call.args[0])
            self.assertLessEqual(call.kwargs["timeout"], 300)
        self.assertIn("--no-continue", retry.args[0])
        self.assertEqual(first.args[0][-1], retry.args[0][-1])

    def test_vercel_only_gets_public_video_access(self):
        site = local_app.VERCEL_SITE
        for path in ("/health", self.path, self.path.replace("/download", "/info"),
                     self.path.replace("/download", "/captions")):
            response = self.request(path, site, "OPTIONS")
            self.assertEqual(response.status, 204)
            self.assertEqual(response.getheader("Access-Control-Allow-Origin"), site)
        self.assertEqual(self.request(self.path, "https://other.vercel.app").status, 403)
        self.assertEqual(self.request("/upload", site, "POST").status, 403)
        self.assertEqual(self.request("/info?url=https://example.invalid", site).status, 403)
        self.assertEqual(self.request("/captions?url=https://example.invalid", site).status, 403)

    def test_invalid_range_never_fetches_whole_video(self):
        with patch.object(server.subprocess, "run") as run:
            for limits in ("&start=3&end=2","&start=0","&start=&end="):
                self.assertEqual(self.request(self.path+limits).status,400)
            run.assert_not_called()

    def test_hosted_private_routes_and_header_only_api_key(self):
        app = self.enterContext(server.ExtractorHTTPServer(("0.0.0.0", 0), server.ExtractorHandler))
        thread = threading.Thread(target=app.serve_forever, args=(0.05,), daemon=True)
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(app.shutdown)
        conn = HTTPConnection("127.0.0.1", app.server_port, timeout=3)
        self.addCleanup(conn.close)

        def status(method, path, headers=None):
            conn.request(method, path, headers=headers or {})
            with conn.getresponse() as response:
                response.read()
                return response.status, response.getheader("X-Content-Type-Options")

        self.assertEqual(status("POST", "/upload"), (403, "nosniff"))
        self.assertEqual(status("GET", "/clip?file=" + "a"*32 + ".mp4"), (403, "nosniff"))
        with patch.object(server, "API_KEY", "header-only"):
            self.assertEqual(status("GET", "/info?key=header-only")[0], 401)
            self.assertEqual(status("GET", "/info", {"X-API-Key":"header-only"})[0], 400)
        for _ in range(server.MAX_ACTIVE_REQUESTS):
            self.assertTrue(app.request_slots.acquire(timeout=2))
        self.assertEqual(status("GET", "/health")[0], 503)

    def test_rate_table_is_bounded(self):
        from collections import defaultdict
        with patch.object(server,"_rate_buckets",defaultdict(list)):
            for i in range(1000):
                self.assertTrue(server._accept_request(i,1))
            self.assertFalse(server._accept_request(1001,2))
            self.assertTrue(server._accept_request(1001,62))
            self.assertEqual(len(server._rate_buckets),1)

    def test_1b_ssrf_and_upload_validation(self):
        self.assertFalse(server._valid_http_url("http://127.0.0.1:8787/health"))
        self.assertFalse(server._valid_http_url("http://169.254.169.254/latest/meta-data/"))
        self.assertTrue(server._valid_http_url("https://www.youtube.com/watch?v=abcdefghijk"))
        self.assertIsNone(server._safe_content_length({"Content-Length": "bad"}, 1000))


if __name__ == "__main__":
    unittest.main()
