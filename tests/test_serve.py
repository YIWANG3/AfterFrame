from __future__ import annotations

import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from media_workspace import cli

SIDECAR_SRC = Path(__file__).resolve().parents[1] / "services" / "sidecar" / "src"


class ServeProtocolTest(unittest.TestCase):
    """Line-delimited JSON protocol of the resident `serve` mode."""

    def test_failed_refresh_does_not_break_the_next_request(self) -> None:
        # A refresh can race a file being moved. Exercise the resident
        # handler's exception path without depending on filesystem timing.
        with tempfile.TemporaryDirectory() as temp_dir:
            catalog = Path(temp_dir) / "demo.afcatalog"
            argv = ["refresh-assets", "--path", str(Path(temp_dir) / "photo.jpg")]
            requests = "".join(json.dumps({"id": i, "argv": argv}) + "\n" for i in (1, 2))
            with (
                patch("sys.stdin", io.StringIO(requests)),
                patch("sys.stdout", io.StringIO()) as output,
                patch.object(cli, "refresh_paths", side_effect=[OSError("file moved"), {"refreshed": 1}]),
            ):
                self.assertEqual(cli.main(["--catalog", str(catalog), "serve"]), 0)

            ready, failed, retried = map(json.loads, output.getvalue().splitlines())
            self.assertTrue(ready["ready"])
            self.assertEqual((failed["id"], failed["code"], failed["stdout"]), (1, 1, ""))
            self.assertIn("OSError: file moved", failed["error"])
            self.assertEqual((retried["id"], retried["code"], retried["error"]), (2, 0, None))
            self.assertEqual(json.loads(retried["stdout"]), {"refreshed": 1})

    def test_roundtrip_and_error_paths(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            catalog = Path(temp_dir) / "demo.afcatalog"
            env = {**os.environ, "PYTHONPATH": str(SIDECAR_SRC)}
            proc = subprocess.Popen(
                [sys.executable, "-m", "media_workspace", "--catalog", str(catalog), "serve"],
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                text=True,
                encoding="utf-8",
                env=env,
            )
            try:
                ready = json.loads(proc.stdout.readline())
                self.assertTrue(ready["ready"])

                def call(request_id, argv):
                    proc.stdin.write(json.dumps({"id": request_id, "argv": argv}) + "\n")
                    proc.stdin.flush()
                    return json.loads(proc.stdout.readline())

                # Happy path: summary against the (empty) catalog
                resp = call(1, ["summary", "--json"])
                self.assertEqual(resp["id"], 1)
                self.assertEqual(resp["code"], 0)
                self.assertEqual(json.loads(resp["stdout"])["assets"], 0)

                # Second request on the same process (the whole point of serve)
                resp2 = call(2, ["list-active-jobs"])
                self.assertEqual(resp2["code"], 0)

                # Unknown command: non-zero code, error captured (not a crash)
                bad = call(3, ["bogus-command"])
                self.assertNotEqual(bad["code"], 0)
                self.assertTrue(bad["error"])

                # Malformed line is ignored; the loop keeps serving
                proc.stdin.write("not json\n")
                proc.stdin.flush()
                resp3 = call(4, ["summary", "--json"])
                self.assertEqual(resp3["id"], 4)
                self.assertEqual(resp3["code"], 0)
            finally:
                proc.stdin.close()
                self.assertEqual(proc.wait(timeout=10), 0)
                proc.stdout.close()

    def test_read_image_metadata_is_served_without_a_catalog_db(self) -> None:
        # Edited exports re-attach the source's EXIF through this command; it
        # must work in the resident process (packaged builds have no python3
        # with the sidecar source on its path) and must not open the catalog.
        from PIL import Image

        with tempfile.TemporaryDirectory() as temp_dir:
            source = Path(temp_dir) / "相册" / "IMG_0001.jpg"
            source.parent.mkdir()
            exif = Image.Exif()
            exif[0x010F] = "TestMake"
            exif[0x0110] = "TestCam X1"
            exif[0x013B] = "Test Author"
            exif[0x8298] = "2026 Test Author"
            Image.new("RGB", (8, 6), "gray").save(source, exif=exif)

            catalog = Path(temp_dir) / "demo.afcatalog"
            env = {**os.environ, "PYTHONPATH": str(SIDECAR_SRC)}
            proc = subprocess.Popen(
                [sys.executable, "-m", "media_workspace", "--catalog", str(catalog), "serve"],
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                text=True,
                encoding="utf-8",
                env=env,
            )
            try:
                self.assertTrue(json.loads(proc.stdout.readline())["ready"])
                proc.stdin.write(json.dumps({"id": 1, "argv": ["read-image-metadata", "--path", str(source)]}) + "\n")
                proc.stdin.flush()
                resp = json.loads(proc.stdout.readline())
                self.assertEqual(resp["code"], 0, resp["error"])
                meta = json.loads(resp["stdout"])
                self.assertEqual(meta["camera_make"], "TestMake")
                self.assertEqual(meta["camera_model"], "TestCam X1")
                self.assertEqual((meta["artist"], meta["copyright"]), ("Test Author", "2026 Test Author"))
                self.assertIn("gps_latitude", meta)
                self.assertFalse(catalog.exists())
            finally:
                proc.stdin.close()
                self.assertEqual(proc.wait(timeout=10), 0)
                proc.stdout.close()


    def test_non_ascii_survives_a_legacy_code_page(self) -> None:
        # Windows pipes default to the ANSI code page. Under cp1252 the
        # request below could not even be read: 坡 is E5 9D A1 in UTF-8 and
        # 0x9D is undefined in cp1252, so the serve loop died on
        # UnicodeDecodeError (山坡上的麋鹿.jpg is an ordinary file name). Once
        # read, writing real Chinese back raised UnicodeEncodeError. The
        # sidecar now switches its own streams to UTF-8.
        with tempfile.TemporaryDirectory() as temp_dir:
            catalog = Path(temp_dir) / "demo.afcatalog"
            env = {**os.environ, "PYTHONPATH": str(SIDECAR_SRC), "PYTHONIOENCODING": "cp1252", "PYTHONUTF8": "0"}
            proc = subprocess.Popen(
                [sys.executable, "-m", "media_workspace", "--catalog", str(catalog), "serve"],
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                text=True,
                encoding="utf-8",
                env=env,
            )
            try:
                self.assertTrue(json.loads(proc.stdout.readline())["ready"])

                def call(request_id, argv):
                    proc.stdin.write(json.dumps({"id": request_id, "argv": argv}, ensure_ascii=False) + "\n")
                    proc.stdin.flush()
                    return json.loads(proc.stdout.readline())

                bad = call(1, ["山坡-命令"])
                self.assertNotEqual(bad["code"], 0)
                self.assertIn("山坡-命令", bad["error"])
                # Still serving after writing it.
                self.assertEqual(call(2, ["summary", "--json"])["code"], 0)
            finally:
                proc.stdin.close()
                self.assertEqual(proc.wait(timeout=10), 0)
                proc.stdout.close()

if __name__ == "__main__":
    unittest.main()
