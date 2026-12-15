import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from humanloop import sample_files, verify_and_load, VerificationError


class ConsumerTest(unittest.TestCase):
    def test_signed_original_and_changed_files(self):
        with TemporaryDirectory(prefix="consumer test ") as directory:
            pack, training = sample_files(directory)
            data = verify_and_load(pack, training)
            self.assertTrue(data.verified and data.review_required)
            self.assertEqual((8, 3, 2), (data.preference_count, data.manifest["queued_prompts"],
                                         len(data.subset.splitlines())))
            original = training.read_bytes()
            modified = Path(directory) / "modified file.jsonl"
            for content in (original.split(b"\n", 1)[1], data.subset, original.replace(b"Tuesday", b"Friday")):
                modified.write_bytes(content)
                with self.assertRaisesRegex(VerificationError, "Supplied training file differs"):
                    verify_and_load(pack, modified)
            pack.write_bytes(pack.read_bytes()[:-10])
            with self.assertRaises(VerificationError):
                verify_and_load(pack, training)


if __name__ == "__main__":
    unittest.main()
