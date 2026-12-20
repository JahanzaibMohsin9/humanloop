# Try HumanLoop

## 30-Second Mainnet + Zero-Install Chain Check

- **Live App (Vercel global CDN, Mainnet + Testnet):** [https://humanloop-me.vercel.app](https://humanloop-me.vercel.app) · [Live ME Mainnet console](https://humanloop-me.vercel.app/#/mainnet) · [GCP backend mirror](https://35-247-188-241.sslip.io)
- **Zero-install on-chain verifier (Node 20+, no `npm install`, no keys):**
  ```bash
  node scripts/verify-chain.mjs
  ```
  Checks every Mainnet (`me-chain`, codes **15** & **16**, `admin: null`, 5 separated role addresses, real Level-2 KYC ME Pass settlement) and Testnet (`mechain_400-1`, codes **33** & **231**) contract, byte-exact reproducible Docker wasm SHA-256, and all **77 recorded transactions**.
- **Security & Proof Ledger:** [`PROOF.md`](../PROOF.md) · [`SECURITY.md`](../SECURITY.md) (12 Kani formal proofs + reproducible Rust 1.81 builds).

## Guided review · About two minutes

On desktop, **Focus view** hides the site navigation. Press **Esc** to return. Use **Restart tour** to reset the steps. The tour never records your screen.

Open the [evidence timeline](https://humanloop-me.vercel.app/#/timeline) to follow each campaign. Campaign 7 shows a [refused second seat](https://humanloop-me.vercel.app/#/timeline/7/2). Campaign 8 shows an [upheld dispute](https://humanloop-me.vercel.app/#/timeline/8/4). Settlement amounts come from the saved ledger. Each transaction link opens the ME node’s JSON response.

Start [Judge Mode](https://humanloop-me.vercel.app/#/judge) or open the [standalone tour](https://humanloop-me.vercel.app/judge-offline.html) saved to your computer. These steps use recorded public testnet evidence. The final ZIP can be verified independently. For a fresh read, use the [live benchmark](https://humanloop-me.vercel.app/#/benchmark/7).

1. Inspect the 5–3 result, then try **Flip one vote**. The count ties and verification catches the edit. Try deleting or adding a row, or including work rejected in campaign 8.
2. Replay the recorded duplicate enrollment and dispute ruling. The second seat was refused and the rejected batch was excluded from the training export.
3. Select **Verify proof pack**. Fit the local word model, edit one row and watch the import stop. Restore the original and download the ZIP.
4. On the last step, choose **Run example**. The function returns zero for two negative numbers. Open the [quality review](https://35-247-188-241.sslip.io/#/quality), inspect the flagged prompts and download the exclusion manifest. The recommendation is retrospective. No model release was authorized.
5. In the [Developer Playground](https://35-247-188-241.sslip.io/#/playground), try **Edit an answer**. Even with all eight rows present, the import stops. Extract the [starter](https://35-247-188-241.sslip.io/humanloop-starter.zip) and run `python example.py` with Python 3.10+ and Node 24 to verify the original offline.
6. In a trusted checkout, run `python demo/consumer/humanloop.py` after `npm ci` to check the same subset offline and reject an edited copy. See the [Python example and notebook](../demo/consumer/README.md).
6. In [Training Lab](https://35-247-188-241.sslip.io/#/lab), compare the two editable replies and expand the prompt holdouts and learned weights. Visit the [evidence library](https://35-247-188-241.sslip.io/#/evidence) to explore all five certificates and the synthetic measurements.

## Other wallet-free paths

1. Open the [interactive replay](https://35-247-188-241.sslip.io/). Campaign 7 is a scripted test with two simulated ME IDs. Its saved evidence gives A five signed votes and B three.
2. Press **Change one vote**. A local copy now shows a tie, but the changed answer fails verification. **Restore original** returns to the signed tally. **Verify live** checks the original against the ME Hub testnet.
3. Open the [certificate](https://35-247-188-241.sslip.io/#/cert/7). The browser reads the contract and automatically verifies the published bundle. Try **Download verified JSONL** and **Evaluation report**. Changing a vote blocks the training download. The raw audit file and alternate node selector are in the expandable sections.
4. Check the [upheld challenge](https://35-247-188-241.sslip.io/#/cert/8) or [sign a preview vote](https://35-247-188-241.sslip.io/#/preview) locally.

### Inspect the disputed data

Open the [benchmark](https://35-247-188-241.sslip.io/#/benchmark/7). Choose **Split votes**, expand one prompt and compare the two answers. Try **Delete a row** and **Hide the quality key**. These are local edits. Follow **Replay a dispute** to campaign 8 and choose **Reveal ruling**. The refused second seat, accepted enrollments and challenged batch are also linked from their respective benchmark pages.

Download the ZIP and training JSONL from campaign 7. Use **Check a proof pack** and **Check your JSONL**, or run the independent [offline verifier](evidence/proof-packs.md). The five published examples predate registered model attribution. The [pilot](../demo/pilot/README.md) is prepared for a future external evaluation.

### Reproduce the evidence

In a clean checkout with Node 24, run `npm ci` then `npm run judge`. Use `npm run judge -- --all` for all five example certificates or `npm run judge:offline -- --all` for the five saved replays. The offline fixture records the block observed during capture. It does not independently authenticate the current chain.

### Optional paid workflow

HumanLoop runs on the **Meta Earth Beta Testnet (`mechain_400-1`)**, with **your own testnet account**. Nothing here uses real money.

**App:** https://35-247-188-241.sslip.io · **Pre-seeded campaign:** [https://35-247-188-241.sslip.io/#/c/6](https://35-247-188-241.sslip.io/#/c/6) · **Certificate example:** [https://35-247-188-241.sslip.io/#/cert/4](https://35-247-188-241.sslip.io/#/cert/4) · **Contract:** `me1mgt372t6vjmxpax53746ywcecum7wg0ye5ptaf42rjwat9qcqnhqsfeacx` (v0.3, no admin)

## 1. Wallet (1 minute)

1. Install the **Meta Earth Wallet** browser extension (ME's recommended wallet), create a wallet and switch it to **testnet**.
2. Copy your `me1…` address.

## 2. Testnet ME ID and MEC (1 minute)

1. Open https://www.mec.me/en-US/faucet → **Testnet ME ID**. Paste your exact address (not a sub-address), choose **Advanced** verification, and submit.
2. On the **Faucet** tab, claim testnet MEC (2 MEC a day). Enrolling as a worker costs one transaction fee of about 0.0001 MEC.

On testnet, ME IDs are simulated (the faucet does no real identity check). On mainnet the same contract query reads real KYC.

## 3. Work as a verified human (2 minutes)

1. Open [Campaigns](https://35-247-188-241.sslip.io/#/campaigns) and connect the Meta Earth Wallet. The **Wallet setup for paid tasks** panel checks your setup live: wallet ✓ · connected ✓ · ME ID found ✓ · level ≥ 2 ✓.
2. Open the pre-seeded campaign. If your wallet can't enroll, the page says why (no ME ID, level too low, …) before the wallet opens; the contract runs the same check.
3. Read the terms; the page shows whether they match the hash stored on chain. **Enroll**: one transaction from your wallet.
4. Answer a few tasks: pick the better reply. Each answer is signed by a key created for this campaign in your browser; there are no more wallet popups.
5. Answer 5 tasks — or answer a few and press **Finish for now** in the sidebar — so your browser re-checks the batch against what you signed and signs a receipt. The contract only pays batches with a valid receipt.
6. After the review window, the round is finalized and your payout arrives in your wallet.

## 4. Verify a dataset

Open a closed campaign's certificate page to check the published audit bundle automatically. Your browser checks every row signature, every batch root and worker receipt, the chain up to the on-chain dataset root, the contract-computed counts and the gold reveal. Press **Change one vote** (or download the bundle, edit one answer, and drop the file back on the page) to watch the check detect the edit immediately.

## 5. Optional: be a requester (needs MEC)

1. **New campaign**: pick a preset (or paste/import items and hidden gold questions) and set the worker terms.
2. **Fund and create**: your wallet locks the rewards in the contract's escrow.
3. On the manage page, review batches with QA signals (gold hit rate, time per task, agreement), challenge rows with a bond (and resolve disputes as the arbiter), or cancel while nobody has enrolled.
4. **Close and certify**: the gold set is revealed and checked against its commitment, unused escrow is refunded, and the contract writes the certificate.

## Things to try

- Connect a **fresh wallet with no ME ID**: the page explains why it can't enroll, and the contract itself refuses the transaction (the wallet reports a failed fee estimate). A recorded example on chain: [8CFBD161…](https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/8CFBD161872E14A23850EFB5A092335E11DDEC185E10DDA94A54C6A30A150A18) ("has no ME ID").
- Try to enroll the **same ME ID twice** in one campaign: refused (one seat per human).
- Every transaction is on the testnet explorer; the run records are in `demo/run_records.json`.

## Notes

- **No wallet installed yet?** Open an active campaign to use **Choose the better reply** and inspect the randomized response order and local secp256k1 signature output before setting up an account.
- **Rows are public:** each row is attributable on-chain to an ME ID and wallet. This is stated in the terms you accept.
- **Problems?** Telegram `@Jbaloch` or open an issue at https://github.com/JahanzaibMohsin9/humanloop/issues.
