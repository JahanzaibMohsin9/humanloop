# Local experiments

## From preferences to a model

[Training Lab](https://35-247-188-241.sslip.io/#/lab) accepts the exact verified JSONL from a selected recorded campaign. It reconstructs the export against the pinned state before fitting. A missing or modified row clears the active model and blocks training. Local file checks run in the browser.

![Local Training Lab with a word-based reranker](lab.png)

The [reference code](../../packages/proofs/src/study.ts) lowercases each response and extracts unique letter and number tokens. The model starts at zero and adds one per token in the chosen response and subtracts one per token in the rejected response. Candidate scores sum their unique token weights. The trained weights and fold results can be downloaded. This intentionally simple model illustrates consumption of preference data. It provides no evidence of improved AI quality.

Every holdout removes **all votes for a prompt** before fitting and scoring that prompt. In campaign 7 the untrained baseline ties eight times. The model matches two held-out choices, misses two and ties four. The separate interactive comparison fits on the whole file and uses editable example replies outside those counts. Campaign 8 has too few rated prompts for holdouts.

## Verification at scale

![Scale chart with timing, throughput, roots and pack results](scale.png)

Use Node 24, run `npm ci`, then `npm run scale`. Run `npm run scale -- 100` for a quick individual size. Only `npm run scale -- --save` replaces the [recorded measurements](../../packages/proofs/test-vectors/scale.json).

| Synthetic labels | Batches / rounds | Verify | Export incl. verification | Build ZIP incl. verification | Peak RSS |
|---:|---:|---:|---:|---:|---:|
| 100 | 5 / 1 | 0.29 s | 0.28 s | 0.30 s | 88 MiB |
| 1,000 | 50 / 1 | 1.60 s | 1.61 s | 1.58 s | 101 MiB |
| 10,000 | 500 / 10 | 28.80 s | 29.23 s | 29.09 s | 277 MiB |

The [generator](../../packages/proofs/scripts/scale.ts) uses 100 synthetic prompts with deterministic test keys, 20 preference rows per receipt and at most 50 batches per round. It runs the actual secp256k1 verifier, rebuilds roots and the training export, and creates a ZIP. A deletion was detected at every size. No network requests, on-chain actions or real users are involved.

Each size ran once in an isolated Windows x64 process on an Intel Core Ultra 5 125U using Node v24.14.0. The CPU and system load affect these numbers. Peak RSS covers the entire process including fixture generation. Signature throughput times answer verification alone. Root timing starts with precomputed leaves. The full verification, verified export and archive measurements overlap. These timings measure local processing and cannot predict network capacity or transaction costs.

The [recorded transactions](../../demo/run_records.json) for campaign 4 used 305,164 gas for proposing one batch and 319,881 gas for finalization. These are measurements for three rows including one quality check. They are separate from the synthetic runs.
