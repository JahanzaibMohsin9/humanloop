# Verify feedback in Python

Use Python 3.10 or newer, Node 24 and a trusted checkout of this repository. Install the Node dependencies with `npm ci` at the repository root. The Python example uses only the standard library. It invokes the same local verifier as the CLI, so it needs that checkout.

## Run the offline demonstration

```sh
python demo/consumer/humanloop.py
```

This reconstructs campaign 7 in a temporary directory, verifies the original ZIP and JSONL, applies the review policy, then demonstrates a blocked import after deleting one row. The verifier accepts eight preferences. The review sets aside three prompts and retains two votes on the meeting summary.

For a step-by-step exercise, [download the notebook](https://35-247-188-241.sslip.io/HumanLoop.ipynb) and open it in the checkout, or use the [copy included in the source](../../web/public/HumanLoop.ipynb). The optional final cell teaches the training loop on 240 synthetic examples with a planted pattern. Those examples have no signatures and stay separate from the verified rows.

## Portable starter

Open the [Developer Playground](https://35-247-188-241.sslip.io/#/playground) or [download the starter](https://35-247-188-241.sslip.io/humanloop-starter.zip). Extract it into a new folder. With Python 3.10+ and Node 24 on PATH, run `python example.py` there. Keep the inner ZIP intact. Run `python humanloop.py` to try the missing-row check.

The starter bundles the Node verifier, pinned checkpoints, proof ZIP, original training JSONL and SHA-256 checksums. The bundle can run without a network connection. Its own checksums cannot authenticate its origin. Use a trusted checkout to verify it independently.

## Use your own downloads

The strict importer requires the exact original training file. The legacy coordinator API adds an `annotator` field. That export and the derived subset both have different bytes and will be rejected.

On the [quality review](https://35-247-188-241.sslip.io/#/quality) choose **Download original** and **Original proof ZIP**. Keep the archive intact. From the repository root, supply both paths.

```sh
python demo/consumer/humanloop.py humanloop-campaign-7.zip humanloop-campaign-7.jsonl
```

From a Python script in the checkout, the equivalent call is

```python
from demo.consumer.humanloop import verify_and_load

data = verify_and_load("humanloop-campaign-7.zip", "humanloop-campaign-7.jsonl")
print(data.preference_count, data.review_required)
print(data.manifest["recommendation"])
print(data.manifest["subset_sha256"])
```

Invalid imports raise an error. The consumer only returns parsed rows after checking the exact bytes, original digest, row count and derived digest. Its offline mode relies on the trusted repository checkpoints. See [proof assumptions and live verification](../../docs/evidence/proof-packs.md).

## Reproduce the exclusions

The [review policy](../../packages/proofs/src/quality.ts) operates after signature verification. It groups by task ID and keeps every original line of a task only if at least two votes agree unanimously and no flags apply. The two additional flags cover wallet-related terms in prompts and a fixed failing example for one known Python answer. The checks do not run uploaded code, evaluate all aspects of correctness or establish safety.

The report uses one-based line numbers in the original UTF-8 JSONL. Concatenate retained lines in their original order, keeping the newline on each line. The subset digest for campaign 7 is `c02ddc2e9a22b3848dbd8584e51bc07b08019e3bd4a557efb88bf300f3278474`. A derived subset has no separate certificate and cannot replace the original import.

Run `python demo/consumer/test_consumer.py` to check deletion, substitution, edits and archive damage.
