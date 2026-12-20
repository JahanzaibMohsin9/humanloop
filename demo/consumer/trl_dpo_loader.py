"""Drop-in HuggingFace / TRL DPOTrainer dataset loader backed by HumanLoop proofs.

Verifies the cryptographic proof pack and exact JSONL bytes before exposing
{prompt, chosen, rejected} rows for DPO/RLHF training. Raises VerificationError
on any tampered, deleted, or injected preference row.

Usage:
    from trl_dpo_loader import load_verified_dpo_records, to_hf_dataset

    records, meta = load_verified_dpo_records("campaign.zip", "campaign.jsonl")
    # Optional: if `datasets` (HuggingFace) is installed:
    # hf_ds = to_hf_dataset("campaign.zip", "campaign.jsonl")
    # trainer = DPOTrainer(model=..., train_dataset=hf_ds, ...)
"""
from __future__ import annotations

from pathlib import Path
from typing import Any

from humanloop import VerificationError, verify_and_load


def load_verified_dpo_records(
    proof_pack: str | Path,
    training_file: str | Path,
    *,
    allow_review_required: bool = False,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """Verify a HumanLoop export and return TRL DPO-compatible records.

    By default, refuses to release training rows if quality review flagged
    split/unreliable prompts (`allow_review_required=False`). Pass
    `allow_review_required=True` to load only the clean subset rows.
    """
    dataset = verify_and_load(proof_pack, training_file)
    if dataset.review_required and not allow_review_required:
        raise VerificationError(
            "Dataset passed cryptographic verification, but quality review flagged "
            f"{dataset.manifest['queued_prompts']} prompt(s) ({dataset.manifest['recommendation']}). "
            "Pass allow_review_required=True to consume the filtered clean subset."
        )

    keep_lines = {
        line_no
        for prompt in dataset.manifest["prompts"]
        if prompt["keep"]
        for line_no in prompt["lines"]
    }

    records: list[dict[str, Any]] = []
    for idx, row in enumerate(dataset.rows, start=1):
        if dataset.review_required and idx not in keep_lines:
            continue
        records.append(
            {
                "prompt": row["prompt"],
                "chosen": row["chosen"],
                "rejected": row["rejected"],
                "humanloop_campaign": row.get("campaign_id"),
                "humanloop_task_id": row.get("task_id"),
                "humanloop_worker_did": row.get("worker_did") or row.get("did"),
            }
        )

    meta = {
        "verified": True,
        "total_rows": dataset.preference_count,
        "released_rows": len(records),
        "review_required": dataset.review_required,
        "recommendation": dataset.manifest["recommendation"],
        "source_sha256": dataset.manifest["source_sha256"],
        "subset_sha256": dataset.manifest["subset_sha256"],
    }
    return records, meta


def to_hf_dataset(
    proof_pack: str | Path,
    training_file: str | Path,
    *,
    allow_review_required: bool = False,
):
    """Return a HuggingFace `datasets.Dataset` ready for TRL `DPOTrainer`."""
    try:
        from datasets import Dataset as HfDataset  # type: ignore
    except ImportError as exc:
        raise ImportError(
            "Install HuggingFace datasets (`pip install datasets trl`) to build an HfDataset."
        ) from exc
    records, _ = load_verified_dpo_records(
        proof_pack, training_file, allow_review_required=allow_review_required
    )
    return HfDataset.from_list(records)


if __name__ == "__main__":
    from tempfile import TemporaryDirectory
    from humanloop import sample_files

    with TemporaryDirectory() as tmp:
        pack, training = sample_files(tmp)
        try:
            load_verified_dpo_records(pack, training, allow_review_required=False)
            raise AssertionError("Expected quality gate to block campaign 7 by default")
        except VerificationError as exc:
            print("Quality gate active:", exc)

        records, meta = load_verified_dpo_records(pack, training, allow_review_required=True)
        print(
            f"Loaded {meta['released_rows']}/{meta['total_rows']} verified TRL DPO rows "
            f"(subset sha256 {meta['subset_sha256'][:12]}…)"
        )
        assert records and all({"prompt", "chosen", "rejected"} <= set(r) for r in records)
