# Security & Verification

This document describes HumanLoop's contract invariants, formal verification proofs, reproducible CosmWasm builds, role separation model, and independent on-chain verification procedure.

## Threat Model & Core Invariants

HumanLoop enforces every identity, financial, and dataset-integrity invariant on chain inside immutable CosmWasm contracts (`admin: null` — no code migration is possible):

1. **Canonical ME ID Gating (`me-id-gate`)**
   - Every enrollment queries Meta Earth's native Stargate DID endpoint `/metaearth.did.Query/Did`.
   - Enforces `DID_STATUS_ACTIVE`, `kyc_level >= campaign.min_kyc_level`, and the **canonical address rule** (`did_info.address == signer_address`), rejecting stale addresses left behind after re-KYC.
   - Never trusts issuer-supplied `DidInfo.pubkey`; derives addresses directly from the signer's compressed secp256k1 key or transaction sender.
   - One seat per ME DID per campaign (`ENROLLMENTS` keyed by `(cid, did)`).
   - Fail-closed error handling: only `codespace: did, code: 111` maps to "no DID"; any infrastructure or schema error rejects the transaction.

2. **Anti-Malleability & Worker-Signed Receipts**
   - Rejects high-S secp256k1 signatures (`s > n/2`) on both ADR-36 enrollment (`EnrollFor`) and worker batch receipts (`ProposeRound`).
   - Rebuilds the RFC 8785 (JCS) enrollment payload on chain; rejects expired nonces and mismatched `terms_hash`.
   - Workers sign every individual preference row and every batch Merkle root with their per-campaign session key. The contract refuses any payout batch without a valid low-S session receipt signature.

3. **Strict Financial Conservation & Payout Resilience**
   - Every funded unit in a campaign sits in exactly one ledger bucket:
     `escrow_available + escrow_pending + escrow_disputed + fee_reserve + earnings_outstanding + paid_total + fees_total + refunded == funded`.
   - Failed direct bank sends fall back via `reply_on_error` into per-DID `EARNINGS`, claimable later via `PayOut` or after re-KYC via `Claim` to the worker's new canonical address.
   - Arbiter silence cannot freeze funds: after `resolve_timeout`, anyone can call `ResolveTimeout` to settle in the worker's favour.

4. **Cross-Contract Model Release Gate (`humanloop-release-gate`)**
   - An immutable companion contract queries `humanloop::Certificate` directly on chain via `WasmQuery::Smart`.
   - Enforces `min_unique_humans`, `min_labels`, `min_kyc_level`, `max_rejection_rate_bps`, anti-concentration `max_single_human_share_bps`, normal gold reveal, non-force-closed completion, and optional exact `dataset_root` match before promoting a model release candidate from `Pending` to `Approved`.

5. **Role Separation**
   - `config_owner`, `default_operator`, `arbiter`, `fee_collector`, and `requester` are independent addresses in the contract.
   - Production Mainnet deployment instantiates all four protocol roles with distinct keys (and a separate 5th wallet for the requester).

## Formal Verification (12 Kani Proofs)

All three core Rust crates include bounded model-checking proofs verified in CI (`verify.yml` → `kani` job) with [Kani](https://model-checking.github.io/kani/):

| Crate | Proof Harness | Invariant Formally Proved |
|---|---|---|
| `humanloop` | `prove_bps_floor_bounds` | `bps_floor(amount, bps) <= amount` and exact floor bracket for all `u64` amounts and `bps <= 2000` |
| `humanloop` | `prove_bps_ceil_brackets_exact` | `bps_floor <= bps_ceil <= bps_floor + 1` and `bps_ceil * 10000 >= amount * bps` |
| `humanloop` | `prove_ledger_conservation_propose_finalize` | `ledger.accounted() == ledger.funded` preserved across campaign funding, proposal, and finalization |
| `humanloop` | `prove_ledger_conservation_dispute_outcomes` | `ledger.accounted() == ledger.funded` preserved across upheld, dismissed, and failed-send dispute rulings |
| `humanloop` | `prove_ledger_conservation_close_refund` | Closing refunds exact `escrow_available + fee_reserve` with zero residual dust or over-refund |
| `humanloop` | `prove_rejection_rate_bps_bounded` | Contract-computed `rejection_rate_bps <= 10000` with zero overflow or division-by-zero |
| `humanloop` | `prove_timing_grace_window_no_overflow` | `propose_end <= settle_end <= resolve_end <= force_close_at` with zero `u64` overflow |
| `humanloop-release-gate` | `prove_policy_soundness_counts_and_kyc` | Approved release guarantees `n_unique_humans`, `n_labels`, `min_kyc_level`, `rejection_rate_bps`, and `dataset_root` |
| `humanloop-release-gate` | `prove_policy_soundness_concentration_cap` | Approved release guarantees `max_labels_per_human * 10000 <= max_single_human_share_bps * n_labels` |
| `humanloop-release-gate` | `prove_policy_soundness_gold_and_close` | Strict policy guarantees `gold_revealed && !force_closed` |
| `me-id-gate` | `prove_kyc_level_roundtrip_and_order` | `KycLevel::from_u8` total domain check, bijection with `as_u8`, and strict monotonicity |
| `me-id-gate` | `prove_low_s_rejects_wrong_length_and_high_first_byte` | Rejects non-64-byte signatures and high-S signatures (`s > n/2`) |

Run locally on Linux/WSL:
```bash
cargo kani -p humanloop
cargo kani -p humanloop-release-gate
cargo kani -p me-id-gate
```

## Reproducible CosmWasm Builds & Zero-Float Verification

ME Network runs `wasmd` / `wasmvm 1.4`, which rejects bulk-memory/reference-types (Rust ≥ 1.82) and any WebAssembly float instruction (`f32.*` / `f64.*`).

1. **Deterministic Linux `amd64` container build:**
   ```bash
   bash scripts/build-wasm-docker.sh --check
   ```
   Rebuilds `did_probe.wasm`, `humanloop.wasm`, and `humanloop_release_gate.wasm` inside `rust:1.81.0-slim-bookworm` with path remapping and checks every SHA-256 against [`artifacts/checksums.txt`](artifacts/checksums.txt).
2. **Zero-install on-chain bytecode & transaction verifier:**
   ```bash
   node scripts/verify-chain.mjs
   ```
   Requires only Node 20+ (no `npm install`, no keys). Queries ME Mainnet and Testnet REST nodes directly and checks every contract's `code_id`, `admin == null`, on-chain `data_hash`, live `Config`, and every recorded transaction hash.

## Coverage

Measured in GitHub Actions (`cargo llvm-cov --workspace --locked --summary-only`):

| File | Line Coverage |
|---|---:|
| `humanloop/src/state.rs` | **100.00%** |
| `me-id-gate/src/address.rs` | **100.00%** |
| `me-id-gate/src/adr36.rs` | **99.18%** |
| `humanloop/src/encoding.rs` | **97.36%** |
| `did-probe/src/contract.rs` | **92.64%** |
| `humanloop/src/contract.rs` | **90.17%** |
| **Workspace Total** (2,105 / 2,353 lines) | **89.46%** |

## Vulnerability Reporting

Please report security issues privately via GitHub Security Advisories on this repository rather than opening a public issue. Include the contract message, state preconditions, and a reproducing unit test or transaction hash.
