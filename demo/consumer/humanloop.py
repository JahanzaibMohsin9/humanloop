"""Small Python consumer for pinned HumanLoop exports. Python 3.10+, Node 24."""
from dataclasses import dataclass
from pathlib import Path
from tempfile import TemporaryDirectory
import hashlib
import json
import subprocess

HERE = Path(__file__).resolve().parent
PORTABLE = (HERE / "verify.mjs").is_file()
ROOT = HERE if PORTABLE else HERE.parents[1]


class VerificationError(ValueError):
    """No data was released by the verifier."""


@dataclass(frozen=True)
class Dataset:
    rows: tuple[dict, ...]
    manifest: dict
    subset: bytes

    @property
    def verified(self) -> bool:
        return True

    @property
    def preference_count(self) -> int:
        return len(self.rows)

    @property
    def review_required(self) -> bool:
        return bool(self.manifest["queued_prompts"] or self.manifest["unrated_prompts"] or not self.rows)


def verify_and_load(proof_pack, training_file) -> Dataset:
    # Freeze the exact input consumed by Python before launching the independent CLI.
    original = Path(training_file).read_bytes()
    with TemporaryDirectory() as folder:
        snapshot = Path(folder) / "input.jsonl"
        snapshot.write_bytes(original)
        command = (["node", "verify.mjs"] if PORTABLE else
                   ["node", "--import", "tsx", "coordinator/scripts/verify-pack.ts"])
        command += ["--json", "--file", str(Path(proof_pack).resolve()), "--training", str(snapshot)]
        proc = subprocess.run(command, cwd=ROOT, capture_output=True, timeout=120)
    if proc.returncode:
        raise VerificationError(proc.stderr.decode("utf-8", errors="replace").strip())
    result = json.loads(proc.stdout)
    review = result["review"]
    digest = hashlib.sha256(original).hexdigest()
    lines = original.splitlines(keepends=True)
    if (digest != result["digest"] or digest != review["source_sha256"]
            or len(lines) != result["labels"] or review["format"] != "humanloop/quality-review/v1"):
        raise VerificationError("Unexpected verifier output")
    keep = {i for p in review["prompts"] if p["keep"] for i in p["lines"]}
    subset = b"".join(line for i, line in enumerate(lines, 1) if i in keep)
    if hashlib.sha256(subset).hexdigest() != review["subset_sha256"]:
        raise VerificationError("Derived file differs from the review manifest")
    return Dataset(tuple(json.loads(line) for line in lines), review, subset)


def sample_files(folder):
    """Reconstruct the two public campaign 7 files without network access."""
    if PORTABLE:
        return HERE / "humanloop-campaign-7.zip", HERE / "humanloop-campaign-7.jsonl"
    subprocess.run(["node", "--import", "tsx", "demo/consumer/fixture.mjs",
                    str(Path(folder).resolve())], cwd=ROOT, check=True, timeout=60)
    return Path(folder) / "sample.zip", Path(folder) / "sample.jsonl"


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pack", type=Path, nargs="?")
    parser.add_argument("training", type=Path, nargs="?")
    options = parser.parse_args()
    if bool(options.pack) != bool(options.training):
        parser.error("Supply both the original ZIP and JSONL, or neither for the offline demo.")
    with TemporaryDirectory() as folder:
        pack, training = ((options.pack, options.training) if options.pack else sample_files(folder))
        try:
            dataset = verify_and_load(pack, training)
        except VerificationError as exc:
            parser.exit(1, f"Import blocked. {exc}\n")
        print("Verified original", dataset.preference_count, "preferences")
        print("Review required", dataset.review_required)
        print(dataset.manifest["recommendation"], "-", dataset.manifest["queued_prompts"], "prompts queued")
        print("Derived rows", dataset.manifest["subset_rows"])
        print("Subset SHA-256", dataset.manifest["subset_sha256"])
        if not options.pack:
            changed = Path(folder) / "deleted.jsonl"
            changed.write_bytes(training.read_bytes().partition(b"\n")[2])
            try:
                verify_and_load(pack, changed)
            except VerificationError as exc:
                if "Supplied training file differs" not in str(exc):
                    raise
                print("Import blocked after deleting a signed row.")
            else:
                raise AssertionError("Deletion went undetected")
