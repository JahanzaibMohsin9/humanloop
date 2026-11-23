# Try HumanLoop in 3 Minutes (Judge Quickstart)

> **DRAFT.** It becomes the README's "Experience mode" section and the in-app "Try it as a judge" panel. Fill in the `[…]` placeholders before submission.

HumanLoop runs on the **Meta Earth Beta Testnet (`mechain_400-1`)**. You use **your own testnet account**. As a worker you need **no MEC and no gas**.

**App:** [HOSTED URL] · **Certificate example:** [CERT URL] · **Contract:** [CONTRACT ADDRESS] ([explorer link])

## 1. Wallet (1 minute)
1. Install the **Meta Earth Wallet** browser extension (ME's recommended wallet): https://chromewebstore.google.com/search/Meta%20Earth%20Wallet
2. Create a wallet and switch it to **Testnet**.
3. Copy your `me1…` address.

*Fallback:* Keplr or Leap also works. The app adds the testnet chain automatically when you connect.

## 2. Testnet ME ID (1 minute)
1. Open https://www.mec.me/en-US/faucet → **Testnet ME ID**.
2. Paste your address, choose **Advanced Verification**, and submit.
3. *(Only if you want to try the requester side)* On the **Faucet** tab, claim 2 MEC.

## 3. Try it (1 minute+)
1. Open [HOSTED URL] and click **Connect**. The judge panel checks your setup live: wallet ✓ · ME ID found ✓ · KYC level ≥ 2 ✓.
2. **As a worker:**
   - Open the pre-seeded campaign, read the terms, and **sign once**.
   - Label a few items; there are no more popups.
   - After the round settles, your payout arrives automatically.
3. **As a verifier:**
   - Open the certificate page and drag in the exported dataset. Every row is checked in your browser.
   - Edit one row and watch it turn red.
4. **As a requester** *(needs 2 MEC)*: create a small campaign from the template, fund it, and watch it fill.

## Things to try
- Connect a **fresh wallet with no ME ID**: enrollment is refused **by the contract**, not just by the UI.
- Try to enroll the **same ME ID twice** in one campaign: it's refused (one seat per human).
- Every action links to the testnet explorer. The full run records are in `demo/run_records.json`.

## Notes
- **Testnet ME IDs are simulated:** the faucet does no real identity check. On mainnet, the same contract query reads real ME ID KYC.
- **Rows are public:** each row is attributable on-chain to a ME DID and wallet. This is stated in the terms you sign.
- **Problems?** [CONTACT: team Telegram handle or GitHub issues link]
