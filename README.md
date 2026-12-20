[![HumanLoop. Verify signed feedback before training.](docs/evidence/cover.png)](https://humanloop-me.vercel.app/#/submission)

# HumanLoop

<p>
  <a href="https://humanloop-me.vercel.app"><img alt="Live App (Vercel CDN)" src="https://img.shields.io/badge/live%20app-humanloop--me.vercel.app-0B6B62?style=flat-square"></a>
  <a href="https://humanloop-me.vercel.app/#/mainnet"><img alt="ME Network Mainnet + Testnet" src="https://img.shields.io/badge/ME%20Network-mainnet%20%2B%20testnet-0B6B62?style=flat-square"></a>
  <a href="contracts/"><img alt="CosmWasm 1.5, Rust 1.81" src="https://img.shields.io/badge/CosmWasm%201.5-Rust%201.81-B7410E?style=flat-square&logo=rust&logoColor=white"></a>
  <a href="SECURITY.md"><img alt="Kani: 12 proofs" src="https://img.shields.io/badge/Kani-12%20formal%20proofs-2E7D32?style=flat-square"></a>
  <a href="SECURITY.md#coverage"><img alt="Contract coverage 89.5%" src="https://img.shields.io/badge/contract%20coverage-89.5%25-2E7D32?style=flat-square"></a>
  <a href="SECURITY.md#reproducible-cosmwasm-builds--zero-float-verification"><img alt="Reproducible wasm" src="https://img.shields.io/badge/wasm-reproducible-2E7D32?style=flat-square"></a>
  <a href="PROOF.md"><img alt="77 verified on-chain txs" src="https://img.shields.io/badge/on--chain-13%20mainnet%20%2B%2064%20testnet%20txs-0B6B62?style=flat-square"></a>
</p>

**[Live ME Mainnet](https://humanloop-me.vercel.app/#/mainnet)** · **[Start Judge Mode](https://humanloop-me.vercel.app/#/judge)** · [Offline HTML](https://humanloop-me.vercel.app/judge-offline.html) · [Quality review](https://humanloop-me.vercel.app/#/quality) · [Training Lab](https://humanloop-me.vercel.app/#/lab) · [Evidence library](https://humanloop-me.vercel.app/#/evidence) · [Submission](https://humanloop-me.vercel.app/#/submission)

[Proof ledger (`PROOF.md`)](PROOF.md) · [Security & Kani (`SECURITY.md`)](SECURITY.md) · [Benchmark & proof packs](https://humanloop-me.vercel.app/#/benchmark/7) · [Check a live certificate](https://humanloop-me.vercel.app/#/cert/7) · [Judge guide](docs/JUDGE_QUICKSTART.md) · [GCP mirror](https://35-247-188-241.sslip.io)

An AI team is comparing two assistants. Five votes favor A, three favor B. Change one vote and the result becomes a tie. HumanLoop anchors human-in-the-loop AI feedback to **Meta Earth ME ID** so buyers—and on-chain **Model Release Gate** contracts—verify who answered and block tampered or under-verified datasets before training or shipping.

### Live on ME Network Mainnet (`me-chain`) & Testnet (`mechain_400-1`)

Two immutable (`admin: null`), byte-for-byte reproducible CosmWasm contracts run live on **ME Network Mainnet** (codes **15** and **16**) with **5 distinct role addresses** (`config_owner`, `operator`, `arbiter`, `fee_collector`, `requester`):

| Network | Contract | Code ID | Address | Key On-Chain Proof |
|---|---|---:|---|---|
| **Mainnet** (`me-chain`) | **`humanloop` v1.0** | `15` | [`me1cyd63p…8j3crx`](https://explorer.mec.me/en-US/accountDetails/me1cyd63pk2wuvjkqmhlvp9884z4h89rqtn8w8xgz9m28hjd2kzj2cq8j3crx) | Real KYC Level-2 ME Pass human (`DID 2611227448077`) enrolled ([`8F097CCA…`](https://explorer.mec.me/en-US/transactions/8F097CCA6882BBB20E86F17D831317F2ECEE3406BCBB0A43DCB7D9A687672AF1)), 23 manually judged blinded preferences settled & paid real MEC ([`D8BD20D4…`](https://explorer.mec.me/en-US/transactions/D8BD20D4DDE02254D69E8979FA446158172B4837E2623F44350D9AE694F6F327)) + 5% fee to separated `fee_collector`, unverified wallet refused on chain ([`6967775E…`](https://explorer.mec.me/en-US/transactions/6967775E6B946BC6554519904CD454D66D086F0390AAD2037B8ED2AA66B417D1)) |
| **Mainnet** (`me-chain`) | **`humanloop-release-gate` v1.0** | `16` | [`me12lgc6d…zpg23t`](https://explorer.mec.me/en-US/accountDetails/me12lgc6d44c0y0tnef8fwjq8d9arrw5jgvrg8ydju5kz7nek9px72qzpg23t) | Cross-contract `WasmQuery::Smart` gate enforcing `min_unique_humans`, `min_labels`, `min_kyc_level`, gold reveal & `dataset_root`; refuses unclosed Campaign #1 on chain ([`CCCE8FC9…`](https://explorer.mec.me/en-US/transactions/CCCE8FC981ABB568B82AEF0777BBF80C5F3270AE8BD5DBC1FE5B6DBE1A5DC308)) |
| **Testnet** (`mechain_400-1`) | **`humanloop` v0.3** | `33` | [`me1mgt372…feacx`](https://www.explorer-testnet.me/en-US/accountDetails/me1mgt372t6vjmxpax53746ywcecum7wg0ye5ptaf42rjwat9qcqnhqsfeacx) | 5 certified datasets, 234/234 verifier checks, all 3 enrollment refusals + upheld dispute (`64` verified txs) |
| **Testnet** (`mechain_400-1`) | **`humanloop-release-gate` v1.1** | `231` | [`me12n3d26…kkap0`](https://www.explorer-testnet.me/en-US/accountDetails/me12n3d266ay73v58e7hmthdmn0wpl4hzg6udg7v585kuv0v8h7s7lqhkkap0) | Refuses Campaign 7 against strict 3-human/40-label policy ([`B63382ED…`](https://www.explorer-testnet.me/en-US/transactions/B63382ED5CA7F35737FBEC9D2D7847D63183D06002EADA8439C6C7E3EC832FBB)) and approves against staging policy ([`075B1020…`](https://www.explorer-testnet.me/en-US/transactions/075B1020A8277A94EFCDAF2B0481022B7C4FAA0819B6AAB60152436E9C2E24C1)) |

**Verify everything on chain with zero installs (Node 20+ only):**
```bash
node scripts/verify-chain.mjs                                       # checks every Mainnet + Testnet contract, SHA-256 & all 77 txs
node scripts/release-gate-cli.mjs --network testnet --cid 7 --min-humans 2 --min-labels 8  # drop-in CI/CD release gate
python demo/consumer/trl_dpo_loader.py                              # verified HuggingFace / TRL DPOTrainer dataset loader
node --import tsx coordinator/scripts/load-bench.ts                 # full-stack 50-worker / 5-campaign SQLite+HTTP concurrency benchmark
```

See **[`PROOF.md`](PROOF.md)** for the full honest separation of Mainnet vs Testnet vs local evidence, and **[`SECURITY.md`](SECURITY.md)** for our **12 Kani formal proofs**, threat model, and reproducible Docker wasm verification.

**Would you ship A?** In [campaign 7](https://humanloop-me.vercel.app/#/quality), three of four prompts split evenly. One signed choice favors a function that returns zero for an all-negative list. Inspect the failed example, keep the original evidence and reproduce the exclusions with the [Python consumer](demo/consumer/README.md) or [TRL DPO loader](demo/consumer/trl_dpo_loader.py).

Try **Change one vote** on the homepage. This scripted example replays eight signed votes from two simulated testnet ME IDs. **Verify live** independently reads the deployed contract. Neither action requires a wallet. [Campaign 8](https://humanloop-me.vercel.app/#/cert/8) shows what happens when a challenge succeeds. [Campaign 11](https://humanloop-me.vercel.app/#/cert/11) shows the recorded evaluation.

## Two minutes, no wallet

[![Judge Mode, with the five to three tally and seven guided steps](docs/evidence/judge.png)](https://35-247-188-241.sslip.io/#/judge)

Use **Judge Mode** to change an answer, inspect a refused enrollment, follow a disputed batch, verify the training file, train a small reranker and take a ZIP away. The tour checks saved records against pinned state and block roots. Download the [standalone HTML](https://35-247-188-241.sslip.io/judge-offline.html) while online or run `npm run build -w @humanloop/web` after installing dependencies and open `web/dist/judge-offline.html` locally.

| Recorded ME testnet evidence | Local experiments |
|---|---|
| Five certificates, 18 paid preferences from three distinct simulated IDs, 234 dataset checks and 18 selected transaction proofs. | A word-based preference model and a synthetic verifier workload at 100, 1,000 and 10,000 labels. |
| [Read the live benchmark](https://35-247-188-241.sslip.io/#/benchmark/7) | [Methods and results](docs/evidence/experiments.md) |

## Trace the evidence and try an import

| [Evidence timeline](https://35-247-188-241.sslip.io/#/timeline/7/2) | [Developer Playground](https://35-247-188-241.sslip.io/#/playground) |
|---|---|
| [![Trace a saved result](docs/evidence/timeline.png)](https://35-247-188-241.sslip.io/#/timeline/8/4) | [![Verify the original training file](docs/evidence/playground.png)](https://35-247-188-241.sslip.io/#/playground) |
| Follow the duplicate seat refusal in campaign 7 or the dispute in campaign 8. The timeline distinguishes transaction proofs, signed answers, contract state and local analysis. | Remove a row or change a reply, then compare the digest and verification result. Select **Your files** to check an original pair locally in the browser. |

[Download the offline starter](https://35-247-188-241.sslip.io/humanloop-starter.zip). Extract the outer ZIP, leave the proof ZIP intact and run `python example.py` in the extracted directory with Python 3.10+ and Node 24. Run `python humanloop.py` to see the deletion rejected. The included verifier uses the same pinned evidence as the site. Use a separately trusted checkout for an independent check.

## Verify in a clean checkout

Use Node 24. These checks need no operator key and send no transactions.

```bash
npm ci
npm run judge           # live ME node + coordinator, campaign 7
npm run judge -- --all  # campaigns 7, 3, 4, 8 and 11
npm run judge:offline   # saved data only, no network calls
npm run scale           # synthetic local measurements, no network or wallet
```

The CLI reconstructs the training data and checks for missing, duplicated or changed rows in the hosted file. It also proves that an edited vote and an omitted quality key fail verification. The offline replay checks the saved inputs for internal consistency. Only a live read confirms what the node currently reports.

**Download verified JSONL** builds the file from the checked rows in your browser. Paid preferences only, excluding quality questions and rejected batches. Use the original `humanloop-campaign-7.jsonl` with the matching proof ZIP. The legacy coordinator export adds an `annotator` alias and fails the strict byte comparison. **Evaluation report** includes vote counts, agreement, item bootstrap intervals when applicable, position bias diagnostics and the training file digest.

## Inspect a benchmark

Open [campaign 7](https://35-247-188-241.sslip.io/#/benchmark/7), choose **Split votes**, and expand a prompt to compare both replies and the signed choices. The 5–3 tally comes from a scripted test. Three of four prompts split evenly. The data cannot support a model release decision. [Campaign 8](https://35-247-188-241.sslip.io/#/benchmark/8) shows how a successful dispute changes the payout and export.

Download the proof pack and training JSONL from the benchmark. From this checkout with Node 24 and `npm ci`, run these commands with the paths to the downloads.

```bash
npm run verify -- --file humanloop-campaign-7.zip
npm run verify -- --file humanloop-campaign-7.zip --training humanloop-campaign-7.jsonl --live
```

The first command works offline for the five example certificates. The second also checks your exact JSONL bytes, the live contract state and block roots. The [verification guide](docs/evidence/proof-packs.md) describes the checkpoint trust model and the 18 selected transactions. Future campaigns require `--live` until independently reviewed checkpoints are added.

```mermaid
flowchart LR
  A[Requester commits inputs and terms] --> B[ME ID enrollment]
  B --> C[Signed choices and receipts]
  C --> D[Review and disputes]
  D --> E[MEC settlement and certificate]
  A --> F[Reveal model mapping after closure]
  E --> G[Independent browser verification]
  F --> G
  G --> H[Benchmark, JSONL and proof pack]
```

The [pilot kit](demo/pilot/README.md) binds the A/B mapping, configurations, prompts by hash, criteria and decision rule before voting. A matching declaration establishes prior attribution by the requester. Provider generation and reviewer independence remain unverified.

## Why Meta Earth

The CosmWasm contract reads the native DID registry to check each wallet at enrollment, reserves one seat per ME ID, and settles confirmed work from MEC escrow. A registered key signs each answer. Testnet identities are simulated, and a valid signature cannot prove whether a reviewer used AI.

## Run history

> **Status: working end to end on Meta Earth testnet.** On 2026-11-25 a participant with a simulated level-2 testnet ME ID ran the whole flow from the web app with the Meta Earth Wallet: create and fund a campaign → enroll → signed answers (including a hidden gold item) → worker receipt → payout round proposed and finalized (paid on chain) → close and certify. The published dataset passes all 30 independent verifier checks, with the chain data read straight from a Meta Earth node rather than from our server, and a single edited answer is detected. Transactions: [`demo/run_records.json`](demo/run_records.json) · verifier output: [`docs/evidence/campaign4_verify.txt`](docs/evidence/campaign4_verify.txt). The contract is immutable (no wasm admin).
>
> **More on chain (2026-12-08):** a second dataset closed by its requester from the Meta Earth Wallet, with 2 payout rounds and 40 passing checks (campaign 3, [`docs/evidence/campaign3_verify.txt`](docs/evidence/campaign3_verify.txt)). Two separate Advanced testnet ME IDs paid in one campaign, with a missed hidden gold question left unpaid and the dataset closed and certified with 65 passing checks (campaign 7, [`docs/evidence/campaign7_verify.txt`](docs/evidence/campaign7_verify.txt); scripted test workers, labelled as such). The contract refuses a Real-Person (level 1) ME ID on a level-2 campaign ([369D6442…](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/369D6442C49EF043FDA4F5F369B957586C526D5E29E6A32CA7FDA028B5C6FC7A)) and a second seat for the same ME ID ([A4D88921…](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/A4D8892105C5EAAC4058AE6BBD9FA98796F1FFC954C48DB4CEEC61D1F6F6F4EC)). A requester challenged two rows with a bond, the arbiter upheld it, and the campaign closed with 37 passing checks ([28C0D513…](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/28C0D5130C6429964FCD9B2B1A3E5789AFC33641ADC60A8AE155B12278BA8A39), [AFF6ED2A…](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/AFF6ED2AF12A5D22657D3DBAAA470BEC99E78373C356E963B0CA77CBFA2BB79D); campaign 8, [`docs/evidence/campaign8_verify.txt`](docs/evidence/campaign8_verify.txt)). Campaign 11 was closed and certified end to end for the demo video (62 passing checks).
>
> **Live demo:** https://35-247-188-241.sslip.io (hosted on a Google Cloud VM in Singapore; see [deploy/gcp](deploy/gcp/README.md)). An open campaign for judges: [#6](https://35-247-188-241.sslip.io/#/c/6). Certified datasets to verify in the browser: [#4](https://35-247-188-241.sslip.io/#/cert/4) · [#7](https://35-247-188-241.sslip.io/#/cert/7). Five-minute guide: [docs/JUDGE_QUICKSTART.md](docs/JUDGE_QUICKSTART.md).
>
> **Prior work:** none. Everything in this repository was designed and built for HARBOR (first commit 2026-11-23).

## Network

| | |
|---|---|
| Chain | Meta Earth Beta Testnet `mechain_400-1` |
| RPC / REST | https://beta-hub-26657.explorer-testnet.me · https://beta-hub-1317.explorer-testnet.me |
| Testnet ME ID + MEC | https://www.mec.me/en-US/faucet |

## How HumanLoop uses Meta Earth

- **ME ID inside the contract.** At enrollment the contract calls ME's whitelisted Stargate query `/metaearth.did.Query/Did` and requires an ACTIVE ME ID at KYC level ≥ the campaign's floor (level 2, Advanced, by default). It also requires the address to be the ME ID's current **canonical** address, which rejects old addresses left behind by re-KYC.
- **One seat per human, not per wallet.** Seats are keyed by the ME DID, so a second wallet doesn't get a second seat: it has no ME ID, or the same DID is already enrolled.
- **Answers tied to a verified person.** Each answer is signed by a session key that the person's wallet registers on chain at enrollment. The contract only pays batches that carry the worker's receipt signed by that key.
- **Escrow and payouts in MEC.** Requesters fund rewards in the contract; `finalize_round` pays workers on chain, and closing refunds the rest and writes a certificate with contract-computed counts (unique verified humans, labels, dataset root).
- **Meta Earth Wallet** (`window.meWallet`), ME's recommended wallet, signs every user transaction. Before the wallet opens, the `can_enroll` query tells a worker why their wallet can't join, if it can't.
- **Everything is a testnet transaction** on `mechain_400-1`: see [`demo/run_records.json`](demo/run_records.json) and [`deployments/testnet.json`](deployments/testnet.json).

On testnet, ME IDs come from the ME faucet and are simulated. On mainnet the same contract query reads real ME ID KYC.

## Trust model

Who can do what, as enforced by the contract (`contracts/humanloop/src/contract.rs`). The contract has **no wasm admin**: nobody can change its code.

| Role | Can | Can't |
|---|---|---|
| **Worker** (an ME ID) | Enroll once per campaign, sign answers with a per-campaign session key, sign a receipt for each batch, claim earnings at the address their ME ID currently points to | Take a second seat with another wallet; be paid for rows outside a batch they signed a receipt for |
| **Requester** | Fund a campaign; challenge rows of a pending batch during the settlement window (with a bond); close with the gold reveal; cancel only while nobody has enrolled | Withdraw escrow owed to workers; change the gold answers after creation (they're committed at creation and checked at close); reject work without an arbiter ruling |
| **Operator** (coordinator key, fixed per campaign) | Propose payout rounds of receipted batches; decide which rows of a batch pass QA (gold, minimum time) | Pay a batch without the worker's receipt signature; move escrow anywhere except to workers, the fee reserve or the requester's refund |
| **Arbiter** (chosen by the requester from the contract's allowlist) | Uphold a challenge (batch rejected, bond refunded) or dismiss it (batch paid, bond goes to the worker) | Delay forever: after `resolve_timeout` anyone can settle the batch in the worker's favour |
| **Config owner** | Change the allowlist, the default operator, the fee rate and the fee collector for future campaigns | Change an existing campaign's reward, fee rate, operator or arbiter; touch escrow |
| **Anyone** | Finalize a round after its window, settle an arbiter timeout, pay out earnings, force-close after `deadline + grace` | — |

What still relies on trust, and how it is contained:
- **QA decisions.** The operator marks rows as accepted or not; the worker's receipt covers every row they submitted, not that decision. Each rejected row's reason is published in the audit bundle and shown to the worker, and the requester can't reject paid work without the arbiter.
- **The arbiter** is a named address, visible on the campaign before anyone enrolls.
- **The website.** The certificate page reads the chain from a Meta Earth node you can choose, not from the HumanLoop server, and the contract address is pinned in the page build. The CLI verifier (`coordinator/scripts/verify-live.ts`) does the same.
- **The fee collector** address is read at payout time, so the config owner could redirect the fee (never worker pay or refunds) of open campaigns.
- **On testnet, ME IDs are simulated** by the faucet; on mainnet the same query reads real KYC.

On testnet one address holds the operator, arbiter and config-owner roles. That's a demo setup, not a requirement: each role is a separate address in the contract.

## Repository

```
contracts/
  me-id-gate/   Rust library: ME ID checks for any CosmWasm contract on Meta Earth
  humanloop/    the marketplace contract: campaigns, ME ID-gated enrollment, receipts, disputes, payouts, certificate
  did-probe/    Spike 1 contract: exercises me-id-gate on testnet, one seat per ME ID
packages/
  proofs/       TypeScript: encodings, Merkle, session signatures, dataset verifier; cross-language test vectors
coordinator/    Fastify + SQLite service: tasks, QA, worker receipts, payout rounds, exports
web/            Vite + React app: worker, requester, certificate and verifier pages (Meta Earth Wallet)
scripts/        TypeScript tooling: keygen, deploy, probe, status, vectors
deployments/    deployed code IDs and contract addresses (testnet)
demo/           run records (tx hashes) for the submission
```

### `me-id-gate`

| Function | What it does |
|---|---|
| `query_did` | Reads `/metaearth.did.Query/Did` via Stargate. The JSON response is decoded with string or numeric enums; `codespace: did, code: 111` → `None`; any other error fails closed |
| `require_human` | ACTIVE ∧ KYC level ≥ floor ∧ **canonical address** (`info.address == addr`), which rejects stale mappings left by re-KYC |
| `addr_from_pubkey` | `bech32("me", ripemd160(sha256(pk33)))`. `DidInfo.pubkey` is issuer-supplied and never trusted |
| `verify_adr36` | Verifies wallet `signArbitrary` signatures in-contract and **rejects high-S** signatures |
| `testing` feature | A mock querier that answers DID queries exactly like the chain, including re-KYC stale mappings and infrastructure errors |

### `humanloop`

| Message | Who | What the contract enforces |
|---|---|---|
| `CreateCampaign` | requester | Exact escrow (`reward × max_tasks + fee`), allowlisted arbiter, terms hash, item root, gold-set commitment |
| `Enroll` | the worker's own tx | For wallets without message signing (the Meta Earth Wallet): the tx signature authenticates the worker; same `require_human` gate and one seat per ME ID |
| `EnrollFor` | operator relays (or the worker) | Rebuilds the signed payload itself, verifies the worker's ADR-36 signature, then `require_human`: ACTIVE, KYC ≥ floor, canonical address. **One seat per ME ID** |
| `ProposeRound` | operator | ≤ 50 batches; each needs a **receipt signed by the worker's session key** (low-S). Caps and escrow are checked; value moves to *pending* |
| `ChallengeBatch` | requester | Inside the settlement window, rows cited, bond posted; value moves to *disputed* |
| `Resolve` / `ResolveTimeout` | arbiter / anyone | Upheld: rejected, bond refunded. Dismissed: worker paid and gets the bond. No ruling in time: worker paid |
| `FinalizeRound` | anyone | Pays every undisputed batch (fee to the collector, reward to the worker's **canonical** address; failures fall back to `Earnings`) and appends the round's Merkle root to the dataset |
| `PayOut` | anyone | Pays held earnings, only to the worker's current canonical address |
| `Claim` | the worker | From the wallet their ME ID is bound to *now* (after re-KYC): moves the seat there and pays held earnings |
| `CloseCampaign` / `ForceClose` | requester / anyone after grace | Gold reveal checked against the commitment, refund, **certificate** with contract-computed counts and `dataset_root` |

Queries include `can_enroll {cid, address}`, which runs the enrollment checks and returns a reason code (`no_me_id`, `kyc_too_low`, `stale_address`, `already_enrolled`, …) so apps can explain a refusal before opening the wallet.

A randomized property test checks the conservation invariant after every step: every funded unit sits in exactly one bucket (available, pending, disputed, fee reserve, earnings, paid, fees, refunded).

## Build & test

You need:
- Rust (stable) for tests
- Rust **1.81.0** with the `wasm32-unknown-unknown` target for release wasm (ME testnet runs wasmvm 1.4, which rejects wasm features emitted by Rust ≥ 1.82)
- Node 24

```bash
cargo test --workspace                     # unit tests, incl. CosmJS ADR-36 and packages/proofs vectors
rustup toolchain install 1.81.0 --profile minimal --target wasm32-unknown-unknown
scripts/build-wasm.sh                      # → artifacts/{did_probe,humanloop}.wasm + checksums.txt
                                           #   (fails if the wasm contains float instructions, when wasm-tools is installed)

npm install                                # npm workspaces: packages/proofs, coordinator, web, scripts
npm test -w @humanloop/proofs              # encodings, signatures, verifier, results tally
npm test -w @humanloop/coordinator         # end to end against a fake chain: answers, receipts, rounds, gold, close, verified bundle
npm run build -w @humanloop/web            # the web app (served by the coordinator)
npm run vectors -w @humanloop/proofs       # regenerate packages/proofs/test-vectors/encodings.json
cd scripts
npm run vectors                            # regenerate packages/proofs/test-vectors/adr36.json
```

### Browser regression tests

After `npm ci`, run these commands from the repository root with Node 24.

```sh
npx --no-install playwright install chromium firefox
npm run build -w @humanloop/web
npm run test:browser
```

Playwright starts a local production preview on port 4173. The tests exercise the full tour, offline HTML, proof downloads, tampered imports, campaign timelines, narrow screens and saved evidence during a simulated testnet outage. They need no wallet, coordinator or live testnet. Rebuild after changing the web app. On Linux, use `playwright install --with-deps chromium firefox` if system libraries are missing.

[GitHub Actions](https://github.com/JahanzaibMohsin9/humanloop/actions/workflows/verify.yml) runs both browsers on pushes and pull requests. Failed runs retain screenshots and traces in the `browser-failures` artifact for seven days. Open a downloaded trace with `npx --no-install playwright show-trace path/to/trace.zip`.

## Spike 1 on testnet

Testnet keys live in `scripts/.env`, which is gitignored. Never use a mainnet / ME Pass recovery phrase here.

```bash
cd scripts
npm run keygen -- deployer      # prints a new me1… address
# faucet: claim 2 MEC + Testnet ME ID (Advanced) for that address
npm run status                  # balances + ME ID for every local key
npm run deploy:probe            # upload + instantiate did-probe (min_level 2)
npm run probe -- did <me1...>   # contract DID query vs LCD, and the level-2 check
npm run probe -- adr36 deployer # ADR-36 signature verified in-contract (+ tampered case)
npm run probe -- register deployer
```

### HumanLoop contract on testnet

```bash
npm run deploy:humanloop                   # upload + instantiate with NO wasm admin
npm run hl -- create                       # small funded campaign
npm run hl -- enroll <key> <cid> [--force] # worker signs the contract's payload, operator relays
npm run hl -- show <cid>
```

Every transaction is appended to `demo/run_records.json`.

### Run the app

```bash
npm install
npm run build -w @humanloop/web            # → web/dist, served by the coordinator
npm run start -w @humanloop/coordinator    # http://localhost:8787
```

The coordinator uses the deployed contract from `deployments/testnet.json` and the operator key `DEPLOYER_MNEMONIC` from `scripts/.env` (or `HL_CONTRACT` / `OPERATOR_MNEMONIC` in `coordinator/.env`). For development, run `npm run dev -w @humanloop/web` too; it proxies `/api` to the coordinator.

### Host it (Docker)

One container serves the web app and the coordinator API:

```bash
cp coordinator/.env.example coordinator/.env   # set OPERATOR_MNEMONIC (testnet key) and PUBLIC_URL
docker build -t humanloop .
docker run -d --name humanloop -p 8787:8787 -v humanloop-data:/data --env-file coordinator/.env humanloop
```

The hosted demo runs this image on a Google Cloud VM behind Caddy (HTTPS); setup and the deploy script are in [deploy/gcp](deploy/gcp/README.md).

Keep `/data` on a persistent volume. It holds the coordinator database, including each campaign's secret gold salt, which the requester needs to close the campaign. Set `PUBLIC_URL` before creating campaigns: it is written into each campaign's spec, terms and gold links.

How a campaign runs:
1. **Requester** fills in items, hidden gold items and worker terms. The coordinator computes `item_root`, the terms hash and the gold commitment; the requester's wallet funds `create_campaign`.
2. **Worker** connects the Meta Earth Wallet. `can_enroll` explains any refusal (no ME ID, level too low, …) before the wallet opens. The browser checks the terms against the on-chain hash, creates a per-campaign session key, and the wallet sends `enroll`.
3. Each answer is signed by the session key over the task id, the chosen response id and the order the responses were shown in. Every coordinator request is signed by that key too.
4. Every few answers the coordinator seals a batch. The worker's browser re-checks every row against what it signed, recomputes the batch root and signs a receipt.
5. The coordinator proposes receipted batches in a round. The requester can review rows with QA signals (gold hit rate, time, agreement) and challenge with a bond. After the window, `finalize_round` pays workers directly.
6. The requester closes: the gold set is revealed and checked against its commitment, unused escrow is refunded, and the contract writes the certificate. The audit bundle and a DPO-format JSONL export are published, and anyone can verify the bundle in the browser on the certificate page.

### Fees on ME testnet

Every transaction must pay **at least 10,000 umec** (CheckTx floor), on top of the 0.02 umec/gas minimum. The scripts always pay `max(10,000, ceil(gas × 0.02))`.

ME accounts are `ethermint.types.v1.EthAccount`, which stock CosmJS can't decode, so the scripts read accounts from the LCD instead.
