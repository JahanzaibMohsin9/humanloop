# Verifying a HumanLoop proof pack

Use a trusted copy of this repository, Node 24 and `npm ci`. On the [benchmark](https://35-247-188-241.sslip.io/#/benchmark/7) choose **Download proof pack**. Save the separate **Training JSONL** for a buyer-side comparison. Keep the original ZIP intact.

```bash
npm run verify -- --file humanloop-campaign-7.zip
npm run verify -- --file humanloop-campaign-7.zip --training humanloop-campaign-7.jsonl --live
```

The CLI exits nonzero on mismatch. The first command makes no network requests. The second reads the ME Hub LCD and compares the relevant block headers through the public CometBFT RPC. The names of the downloaded files may differ if you saved duplicates. A training file must match byte for byte, including the trailing newline.

## What is checked

- The verifier pins the deployment and checks the complete contract query snapshot against the digest from this checkout or a live read. The archive cannot supply its own trusted checkpoint.
- The signed rows, receipts, batch roots, quality key, identities and certified counts are rechecked. All settled batches, including rejected ones, must be available for the benchmark. Rejected and quality rows never enter training data.
- The campaign and certificate must agree on the terms hash. A revealed declaration must match the commitment and the complete set of non-quality inputs. Without a reveal, the comparison carries no verified model names.
- The report recounts votes and resamples prompts 2,000 times with a fixed seed. Cost per paid preference rounds to the nearest umec and includes reviewer payouts and protocol fees. Gas and off-chain costs are excluded.
- For each selected record the verifier hashes transaction bytes and reconstructs the Merkle root over transaction hashes at height H. It encodes deterministic ABCI results including code, data and gas and compares the result root to the next block at H+1. A refusal has a nonzero execution code. The human-readable reason and event labels are descriptive.
- The verifier rebuilds the canonical, uncompressed archive and compares the exact bytes. Repacking, removing a member or editing the report fails the check. The manifest is an inventory. It cannot by itself establish authenticity.

## Trust and coverage

[Checkpoints](../../packages/proofs/test-vectors/checkpoints.json) cover 18 selected transactions across campaigns 3, 4, 7, 8 and 11. The proof pack includes selected transactions and the supporting [block data](../../packages/proofs/test-vectors/proofs.json). It does not prove the full history of every payment. These are independent transaction checks and a separately pinned contract state snapshot. This verifier does not implement validator-set authentication or a cryptographic state query proof. Live mode relies on the selected public nodes. Testnet DIDs can be simulated.

For a new campaign, use `--live`. A pack without reviewed checkpoints reports zero transaction proofs. To maintain this list, inspect the transaction and campaign IDs, add the selected hash, block height and title to [records.json](../../web/src/records.json) and run `node --import tsx coordinator/scripts/capture.ts` from the repository root in a clean working tree. This regenerates local checkpoint files. Compare the diff with an independent node and inspect the exact contract calls before accepting it. Never refresh a trusted digest only to make a failed check pass.
