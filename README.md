# HumanLoop

**AI feedback data where every row is signed by a verified unique human, provable on-chain.**

Built on [Meta Earth](https://www.mec.me) for MetaEarth Hackathon 2026: HARBOR (AI & Trust Infrastructure track).

HumanLoop is a marketplace for human judgment (preference pairs, evaluations and ratings). Its CosmWasm contract reads **ME ID** natively, so:
- only verified people can join, with one seat per person however many wallets they hold
- every answer is signed by that person's key
- every dataset ships with a certificate that anyone can check

> **Status: early development.** The ME ID gate library and the core `humanloop` contract are done and **live on testnet** (immutable, no wasm admin). Spike 1 passed: the contract reads ME IDs in-contract and verifies wallet signatures on chain (`deployments/testnet.json`, `demo/run_records.json`). The shared proofs package, the coordinator and the web app (worker, requester, certificate and verifier pages) are built and tested end to end against an in-memory contract. Next: a full testnet run with real ME IDs.

## Network

| | |
|---|---|
| Chain | Meta Earth Beta Testnet `mechain_400-1` |
| RPC / REST | https://beta-hub-26657.explorer-testnet.me · https://beta-hub-1317.explorer-testnet.me |
| Testnet ME ID + MEC | https://www.mec.me/en-US/faucet |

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
- Node 20+

```bash
cargo test --workspace                     # unit tests, incl. CosmJS ADR-36 and packages/proofs vectors
rustup toolchain install 1.81.0 --profile minimal --target wasm32-unknown-unknown
scripts/build-wasm.sh                      # → artifacts/{did_probe,humanloop}.wasm + checksums.txt
                                           #   (fails if the wasm contains float instructions, when wasm-tools is installed)

npm install                                # npm workspaces: packages/proofs, scripts
npm test -w @humanloop/proofs              # encodings, signatures, verifier
npm run vectors -w @humanloop/proofs       # regenerate packages/proofs/test-vectors/encodings.json
cd scripts
npm run vectors                            # regenerate packages/proofs/test-vectors/adr36.json
```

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
