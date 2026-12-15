"""Exercise the exact archive delivered by the production web build."""
import hashlib
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from zipfile import ZipFile

from humanloop import sample_files

ROOT = Path(__file__).resolve().parents[2]


class StarterTest(unittest.TestCase):
    def test_portable_consumer(self):
        with TemporaryDirectory() as folder, ZipFile(ROOT / "web/dist/humanloop-starter.zip") as archive:
            hashes = dict(line.split("  ", 1)[::-1] for line in archive.read("SHA256SUMS").decode().splitlines())
            self.assertEqual(set(archive.namelist()), set(hashes) | {"SHA256SUMS"})
            for name, digest in hashes.items():
                self.assertEqual(hashlib.sha256(archive.read(name)).hexdigest(), digest)
            with TemporaryDirectory() as source:
                for original in sample_files(source):
                    name = f"humanloop-campaign-7{original.suffix}"
                    self.assertEqual(archive.read(name), original.read_bytes())
            archive.extractall(folder)
            for command, expected in [("example.py", "8 verified preferences"),
                                      ("humanloop.py", "Import blocked after deleting a signed row.")]:
                output = subprocess.check_output([sys.executable, command], cwd=folder, text=True, timeout=60)
                self.assertIn(expected, output)


if __name__ == "__main__":
    unittest.main()
