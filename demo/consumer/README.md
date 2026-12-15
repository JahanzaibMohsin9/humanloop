# Verify feedback in Python

Use Python 3.10 or newer, Node 24 and a trusted checkout of this repository. Install the Node dependencies with `npm ci` at the repository root. The Python example uses only the standard library. It invokes the same local verifier as the CLI, so it needs that checkout.

## Run the offline demonstration

```sh
python demo/consumer/humanloop.py
```

This reconstructs campaign 7 in a temporary directory, verifies the original ZIP and JSONL, applies the review policy, then demonstrates a blocked import after deleting one row. The verifier accepts eight preferences. The review sets aside three prompts and retains two votes on the meeting summary.

For a step-by-step exercise, [download the notebook](https://35-247-188-241.sslip.io/HumanLoop.ipynb) and open it in the checkout, or use the [copy included in the source](../../web/public/HumanLoop.ipynb). The optional final cell teaches the training loop on 240 synthetic examples with a planted pattern. Those examples have no signatures and stay separate from the verified rows.

## Use your own downloads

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
