import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest
from uuid import uuid4


ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "saas-worker"), str(ROOT / "extractor-server")]
import export_worker


class StorageFixture:
    def __init__(self, source, exported):
        self.source = source
        self.exported = exported
        self.job = {key: str(uuid4()) for key in ("workspace_id", "project_id", "id", "lease_id", "clip_id")}
        self.source_id = str(uuid4())
        self.prefix = self.job["workspace_id"] + "/" + self.job["project_id"] + "/"
        self.settings = {"ratio": "9:16"}
        self.rpc_calls = []
        self.transfers = []
        self.completes = True

    def one(self, table, columns, **filters):
        if table == "clips":
            return {"source_id": self.source_id, "start_ms": 1000, "end_ms": 3000, "settings": self.settings}
        return {"object_key": self.prefix + self.source_id}

    def rpc(self, name, args):
        self.rpc_calls.append((name, args))
        return self.completes if name == "complete_clipsme_export" else True

    def download(self, key, path):
        self.transfers.append(("download", key))
        shutil.copyfile(self.source, path)

    def upload(self, key, path, size):
        self.transfers.append(("upload", key))
        shutil.copyfile(path, self.exported)

    def delete(self, key):
        self.transfers.append(("delete", key))


class WorkerTest(unittest.TestCase):
    def setUp(self):
        directory = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.client = StorageFixture(directory / "source.mp4", directory / "export.mp4")
        self.stop = threading.Event()

    def test_browser_only_layout_does_not_download_source(self):
        self.client.settings["split"] = True
        export_worker.run_job(self.client, self.client.job, self.stop)
        self.assertEqual(self.client.transfers, [])
        name, params = self.client.rpc_calls[-1]
        self.assertEqual((name, params["outcome"], params["error_code"]),
                         ("update_clipsme_job", "failed", "browser_export_required"))

    def test_cancelled_job_does_not_start_a_transfer(self):
        self.stop.set()
        export_worker.run_job(self.client, self.client.job, self.stop)
        self.assertEqual(self.client.transfers, [])

    @unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "FFmpeg and ffprobe are required")
    def test_real_export_publishes_scoped_asset(self):
        subprocess.run(
            ["ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=8:duration=4",
             "-f", "lavfi", "-i", "sine=frequency=800:duration=4",
             "-c:v", "libx264", "-threads", "2", "-c:a", "aac", str(self.client.source)],
            check=True,
        )
        export_worker.run_job(self.client, self.client.job, self.stop)
        name, result = self.client.rpc_calls[-1]
        self.assertEqual(name, "complete_clipsme_export")
        self.assertEqual(self.client.transfers[-1], ("upload", self.client.prefix + result["asset_id"]))
        self.assertEqual(result["job_lease"], self.client.job["lease_id"])
        self.assertEqual(result["asset_bytes"], self.client.exported.stat().st_size)
        streams = json.loads(subprocess.check_output(
            ["ffprobe", "-v", "error", "-show_streams", "-of", "json", str(self.client.exported)]
        ))["streams"]
        video, audio = streams
        self.assertEqual((video["width"], video["height"], video["codec_name"], audio["codec_name"]),
                         (1080, 1920, "h264", "aac"))
        self.assertAlmostEqual(float(video["duration"]), 2.0)


if __name__ == "__main__":
    unittest.main()
