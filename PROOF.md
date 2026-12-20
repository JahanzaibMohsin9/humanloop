# HumanLoop On-Chain & Verification Proof Ledger

Every claim in this repository is backed by reproducible on-chain transactions, deterministic CosmWasm builds, and formal verification proofs. We explicitly separate **ME Network Mainnet** (real KYC Level-2 ME Pass identity and real MEC), **ME Beta Testnet** (simulated faucet ME IDs), and **local/CI verification**.

Verify every contract, immutable admin (`null`), reproducible bytecode SHA-256, live config, and all **77 recorded transactions** (13 Mainnet + 64 Testnet) with zero dependencies (`npm install` not required):

```bash
node scripts/verify-chain.mjs
```

---

## 1. ME Network Mainnet (`me-chain`) — Real KYC Level-2 ME ID & Real MEC

### Immutable Reproducible Contracts

| Contract | Code ID | Mainnet Address | Admin | Reproducible SHA-256 (`artifacts/checksums.txt`) |
|---|---|---|---|---|
| **`humanloop` v1.0** | `15` | [`me1cyd63pk2wuvjkqmhlvp9884z4h89rqtn8w8xgz9m28hjd2kzj2cq8j3crx`](https://explorer.mec.me/en-US/accountDetails/me1cyd63pk2wuvjkqmhlvp9884z4h89rqtn8w8xgz9m28hjd2kzj2cq8j3crx) | `null` (immutable) | `9cf01e661dc6a099b6b21abbef722e5b1398929c2cbd3a20158bf62c3a04c6d7` |
| **`humanloop-release-gate` v1.0** | `16` | [`me12lgc6d44c0y0tnef8fwjq8d9arrw5jgvrg8ydju5kz7nek9px72qzpg23t`](https://explorer.mec.me/en-US/accountDetails/me12lgc6d44c0y0tnef8fwjq8d9arrw5jgvrg8ydju5kz7nek9px72qzpg23t) | `null` (immutable) | `622c130c6f578beb24899552c20398bcd61791c5781efd199efa01475dc40d8d` |

### Mainnet Role Separation (5 Distinct Addresses)

| Protocol Role | Mainnet Address |
|---|---|
| `config_owner` (`deployer`) | [`me1ylfemj5599fllypjfgp25z5uhhnxyjuxm037hy`](https://explorer.mec.me/en-US/accountDetails/me1ylfemj5599fllypjfgp25z5uhhnxyjuxm037hy) |
| `default_operator` | [`me1csregz9a4upu3uqgac68hzez42rnjev70qt4el`](https://explorer.mec.me/en-US/accountDetails/me1csregz9a4upu3uqgac68hzez42rnjev70qt4el) |
| `arbiter` (allowlisted) | [`me10jxnz4f55zlpx6wq2de8k4e739h20xj3njglaq`](https://explorer.mec.me/en-US/accountDetails/me10jxnz4f55zlpx6wq2de8k4e739h20xj3njglaq) |
| `fee_collector` | [`me14xlqsmysrw3l5xydexxy37k4a7x5j2m80xc6a5`](https://explorer.mec.me/en-US/accountDetails/me14xlqsmysrw3l5xydexxy37k4a7x5j2m80xc6a5) |
| `requester` (Campaign #1) | [`me1fhyhtc8tw2w90exxzhql7uhpf43lgvqg04m68x`](https://explorer.mec.me/en-US/accountDetails/me1fhyhtc8tw2w90exxzhql7uhpf43lgvqg04m68x) |

### Mainnet End-to-End Activity (13 Verified Transactions)

Full machine-readable record: [`demo/mainnet_run_records.json`](demo/mainnet_run_records.json) · Live browser inspector: [https://humanloop-me.vercel.app/#/mainnet](https://humanloop-me.vercel.app/#/mainnet).

| # | Step | Result | Mainnet Explorer |
|---:|---|---|---|
| 1 | Store reproducible `humanloop.wasm` (`code_id 15`) | OK (`0`) | [`15C8ED0F…`](https://explorer.mec.me/en-US/transactions/15C8ED0FB2A94DF3E85A45090F5F8B6F6F536826A618970367A7DC08EF52E509) |
| 2 | Instantiate immutable `humanloop` (4 distinct roles, `admin: null`) | OK (`0`) | [`DBAC35AB…`](https://explorer.mec.me/en-US/transactions/DBAC35AB2099E1BBCC6D319EC61548725633DFB454A2C1E548BCFB161DEC3019) |
| 3 | Store reproducible `humanloop_release_gate.wasm` (`code_id 16`) | OK (`0`) | [`63CFBE16…`](https://explorer.mec.me/en-US/transactions/63CFBE167658D6D9001A1DC29EEF74C559B5B97E3D7D8D6F5C544D4D02FE4EF8) |
| 4 | Instantiate immutable `humanloop-release-gate` (`admin: null`) | OK (`0`) | [`7146490F…`](https://explorer.mec.me/en-US/transactions/7146490FB4C88C3F308BA579CB33CD0F31592511E8B8F859CCFCA705E2A59792) |
| 5 | Fund 4 separated protocol wallets (`operator`, `arbiter`, `requester`, `unverified`) | OK (`0`) | [`430F4096…`](https://explorer.mec.me/en-US/transactions/430F40964EC996CF30B7EDFFC276FE9DDE42779A6FD13D2714878628F98D198A) |
| 6 | Create & fund Mainnet Campaign #1 (`72,450 umec`, 20 blinded prompts + 3 gold traps, `min_kyc_level: 2`) | OK (`0`) | [`D3AD999F…`](https://explorer.mec.me/en-US/transactions/D3AD999F99247A62FDEC5CAB8603A2DEE56CC3D0D227EFFA7475A9EAE66611C2) |
| 7 | **Refuse `Enroll` from unverified wallet (`no_me_id`) on chain** | **Refused (`5`, expected)** | [`6967775E…`](https://explorer.mec.me/en-US/transactions/6967775E6B946BC6554519904CD454D66D086F0390AAD2037B8ED2AA66B417D1) |
| 8 | Register strict production Model Release Policy (`min_unique_humans: 3`, `min_labels: 40`) | OK (`0`) | [`194D0138…`](https://explorer.mec.me/en-US/transactions/194D0138208BA4D91B7511110AFC50A3B948E4004E72E6DA19F793064B3A5CF5) |
| 9 | Send `0.001 MEC` enroll gas to real KYC Level-2 ME Pass wallet | OK (`0`) | [`8EFBD41D…`](https://explorer.mec.me/en-US/transactions/8EFBD41DBAFF11AECEBA7C4377BAED2EA9E3EA6420F1E33D4FB3951A13C608D7) |
| 10 | **Real KYC Level-2 ME Pass human (`DID 2611227448077`, `region: pak`) enrolled as Seat #1** | OK (`0`) | [`8F097CCA…`](https://explorer.mec.me/en-US/transactions/8F097CCA6882BBB20E86F17D831317F2ECEE3406BCBB0A43DCB7D9A687672AF1) |
| 11 | Separated `operator` proposes Round #1 (23 manually judged blinded preferences, low-S session receipt verified on chain) | OK (`0`) | [`F5C24440…`](https://explorer.mec.me/en-US/transactions/F5C24440B25918B47BA73F43FB4BD0071F6C15E034DD1F6F3C294FD10C43D9A2) |
| 12 | **Finalize Round #1: pays `+23,000 umec` real MEC to real KYC-2 ME Pass wallet + `1,150 umec` (5%) fee to separated `fee_collector`** | OK (`0`) | [`D8BD20D4…`](https://explorer.mec.me/en-US/transactions/D8BD20D4DDE02254D69E8979FA446158172B4837E2623F44350D9AE694F6F327) |
| 13 | **Cross-contract `humanloop-release-gate` refuses unclosed Campaign #1 via live `WasmQuery::Smart`** | **Refused (`5`, expected)** | [`CCCE8FC9…`](https://explorer.mec.me/en-US/transactions/CCCE8FC981ABB568B82AEF0777BBF80C5F3270AE8BD5DBC1FE5B6DBE1A5DC308) |

**Honest disclosure on Mainnet:** Seat #1 is the team captain's own real KYC Level-2 ME Pass account (`DID 2611227448077`), who manually evaluated all 23 blinded pairs (20 non-gold: 12 Alpha / 8 Beta; 2/3 hidden gold checks passed; signed submission archived in [`demo/mainnet-pilot/mainnet-cid1-e1.json`](demo/mainnet-pilot/mainnet-cid1-e1.json)). Mainnet Campaign #1 remains open for 2 additional verified KYC-2 ME Pass seats before normal closure.

---

## 2. ME Beta Testnet (`mechain_400-1`) — Full Lifecycle, Disputes & Cross-Contract Gate

- **64/64 verified testnet transactions** in [`demo/run_records.json`](demo/run_records.json).
- **5 certified closed datasets** (Campaigns 3, 4, 7, 8, 11) passing **234/234** independent cryptographic checks (`npm run judge -- --all`).
- **All 3 enrollment refusals proven on chain:** no ME ID (`8CFBD161…`), KYC Level 1 on a Level 2 campaign (`369D6442…`), and duplicate second seat for the same ME ID (`A4D88921…`).
- **Upheld dispute proven on chain** (Campaign 8): bonded `ChallengeBatch` (`28C0D513…`) + arbiter `Resolve { upheld: true }` (`AFF6ED2A…`) excluding rejected rows from the verified training export.
- **Cross-contract `humanloop-release-gate` (`code_id 231`, immutable, [`me12n3d26…kkap0`](https://www.explorer-testnet.me/en-US/accountDetails/me12n3d266ay73v58e7hmthdmn0wpl4hzg6udg7v585kuv0v8h7s7lqhkkap0)):**
  - Strict production policy (`min_unique_humans: 3`, `min_labels: 40`) vs Campaign 7 → **Refused on chain (`code=5`)**: `B63382ED5CA7F35737FBEC9D2D7847D63183D06002EADA8439C6C7E3EC832FBB`.
  - Staging policy (`min_unique_humans: 2`, `min_labels: 8`, gold revealed) vs Campaign 7 → **Approved on chain (`code=0`)**: `075B1020A8277A94EFCDAF2B0481022B7C4FAA0819B6AAB60152436E9C2E24C1`.

**Honest disclosure on Testnet:** Testnet ME IDs come from the ME faucet and are simulated. On testnet, `deployer` holds the operator, arbiter, and config-owner roles; production role separation is demonstrated on Mainnet (5 distinct addresses above).

---

## 3. Formal Verification, Reproducible Builds & Full-Stack Load Benchmark

- **12 Kani Formal Proofs** ([`SECURITY.md`](SECURITY.md)): formally proving fee math bounds, exact ledger conservation across proposal/dispute/finalization/close, timing overflow safety, anti-concentration policy soundness, low-S anti-malleability, and KYC lattice ordering.
- **Reproducible Docker CosmWasm Builds:** `bash scripts/build-wasm-docker.sh --check` rebuilds all 3 contracts in `rust:1.81.0-slim-bookworm` (`linux/amd64`) and verifies byte-exact match against [`artifacts/checksums.txt`](artifacts/checksums.txt) + zero WebAssembly float instructions.
- **Full-Stack Coordinator Concurrency Benchmark** (`node --import tsx coordinator/scripts/load-bench.ts`): exercises the real Fastify server, disk-backed SQLite, `X-HL-Auth` secp256k1 verification, Merkle batch sealing, round finalization, and independent `verifyBundle` across **5 concurrent campaigns, 50 concurrent verified humans, 550 signed answers, 148 Merkle batches, and 1,594 authenticated HTTP requests** in **12.98 s** (**42.4 answers/sec**, **7.27 ms p50 HTTP latency**, **1,962/1,962 independent checks passed**).
- **Drop-In AI Engineering Integrations:**
  - HuggingFace / TRL `DPOTrainer` verified loader: [`demo/consumer/trl_dpo_loader.py`](demo/consumer/trl_dpo_loader.py)
  - Zero-dependency CI/CD Model Release Gate CLI: [`scripts/release-gate-cli.mjs`](scripts/release-gate-cli.mjs)
