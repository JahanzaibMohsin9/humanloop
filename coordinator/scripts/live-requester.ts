// Live testnet check of the requester path through the real coordinator code:
// draft → funded create_campaign (signed by the operator key acting as the
// requester) → registration (tx lookup + on-chain comparison) → can_enroll.
//   npx tsx scripts/live-requester.ts
import { SigningCosmWasmClient } from "@cosmjs/cosmwasm";
import { DirectSecp256k1HdWallet } from "@cosmjs/proto-signing";
import { liveChain } from "../src/chain.js";
import { loadConfig } from "../src/config.js";
import { openDb } from "../src/db.js";
import { Coordinator } from "../src/service.js";

const cfg = loadConfig();
const chain = await liveChain(cfg);
const svc = new Coordinator(openDb(":memory:"), chain, cfg);
const requester = chain.operator;

const item = (i: number) => ({
  prompt: `Live check ${i}: which reply is more helpful?`,
  responses: [
    { id: `a${i}`, text: `A specific, correct reply ${i}.` },
    { id: `b${i}`, text: `A vague reply ${i}.` },
  ],
});
const draft = await svc.createDraft({
  requester,
  title: "Live requester check",
  instructions: "Pick the more helpful reply.",
  items: [1, 2, 3].map(item),
  gold: [{ item: item(9), expected_id: "a9" }],
  terms_text: "Live check terms: testnet only; enrollment and payouts are public on-chain and attributable to your ME ID.",
  license_id: "CC-BY-4.0",
  assignee: "HumanLoop testnet",
  reward_per_task: "1000",
  answers_per_item: 1,
  max_tasks_per_worker: 5,
  min_kyc_level: 2,
  duration_seconds: 3 * 86_400,
  settlement_window: 300,
  resolve_timeout: 3_600,
  challenge_bond_bps: 1_000,
  gold_every: 3,
});
console.log(`draft ${draft.draft_id}: ${draft.max_tasks} tasks, funds ${draft.funds[0].amount} umec`);

// The requester's wallet would send this; here the operator key does.
const wallet = await DirectSecp256k1HdWallet.fromMnemonic(cfg.operatorMnemonic, { prefix: "me" });
const client = await SigningCosmWasmClient.connectWithSigner(cfg.rpc, wallet);
(client as any).getAccount = async (a: string) => {
  const r = (await (await fetch(`${cfg.lcd}/cosmos/auth/v1beta1/accounts/${a}`)).json()) as any;
  const acc = r.account.base_account ?? r.account;
  return { address: acc.address, accountNumber: Number(acc.account_number), sequence: Number(acc.sequence), pubkey: null };
};
const gas = 600_000;
const res = await client.execute(requester, cfg.contract, draft.msg, { amount: [{ denom: "umec", amount: String(Math.max(10_000, gas * 0.02)) }], gas: String(gas) }, "HumanLoop: live requester check", draft.funds);
console.log(`create tx ${res.transactionHash} (gas ${res.gasUsed})`);

let reg: { cid: number } | null = null;
for (let i = 0; i < 15 && !reg; i++) {
  try {
    reg = await svc.registerCampaign(draft.draft_id, res.transactionHash);
  } catch (e) {
    if (i === 14) throw e;
    await new Promise((r) => setTimeout(r, 2000));
  }
}
console.log(`registered campaign ${reg!.cid}`);
const c = await svc.campaign(reg!.cid);
console.log(`on chain: "${c.title}", ${c.max_tasks} tasks, escrow ${c.ledger.escrow_available} umec, status ${c.status}`);
console.log("can_enroll (operator, no ME ID):", JSON.stringify(await chain.canEnroll(reg!.cid, requester)));
const close = await svc.closeMsg(reg!.cid);
console.log("close msg prepared:", Object.keys(close.close_campaign).join(", "));
