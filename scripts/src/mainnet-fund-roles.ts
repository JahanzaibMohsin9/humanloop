// Distributes small gas / campaign funding from `deployer` to the separated
// mainnet role wallets (operator, arbiter, requester, fee_collector, unverified)
// plus any extra worker me1... addresses passed on the command line.
//
// Usage:
//   ME_NETWORK=mainnet npx --prefix scripts tsx scripts/src/mainnet-fund-roles.ts [me1worker1 me1worker2 me1worker3]
import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx";
import { CHAIN_ID, DENOM, NETWORK, formatMec } from "./config.js";
import { record, send, signingClient, walletFor } from "./chain.js";

if (NETWORK !== "mainnet") {
  throw new Error("Run with ME_NETWORK=mainnet");
}

const { client, address: deployer } = await signingClient("deployer");
const bal = await client.getBalance(deployer, DENOM);
console.log(`[${CHAIN_ID}] deployer ${deployer} balance: ${formatMec(bal.amount)}`);

const operator = (await walletFor("operator")).address;
const arbiter = (await walletFor("arbiter")).address;
const requester = (await walletFor("requester")).address;
const unverified = (await walletFor("unverified")).address;
const workerAddrs = process.argv.slice(2).filter((a) => a.startsWith("me1"));

const transfers: Array<{ label: string; to: string; umec: string }> = [
  { label: "operator (gas)", to: operator, umec: "350000" },          // 0.0035 MEC
  { label: "arbiter (gas)", to: arbiter, umec: "100000" },            // 0.0010 MEC
  { label: "requester (escrow+gas)", to: requester, umec: "500000" }, // 0.0050 MEC
  { label: "unverified (refusal tx gas)", to: unverified, umec: "50000" }, // 0.0005 MEC
  ...workerAddrs.map((to, i) => ({
    label: `mainnet-worker-${i + 1} (enroll gas)`,
    to,
    umec: "50000", // 0.0005 MEC (5x single enroll fee)
  })),
];

const msgs = transfers.map((t) => ({
  typeUrl: "/cosmos.bank.v1beta1.MsgSend",
  value: MsgSend.fromPartial({
    fromAddress: deployer,
    toAddress: t.to,
    amount: [{ denom: "umec", amount: t.umec }],
  }),
}));

const totalNeeded = transfers.reduce((s, t) => s + BigInt(t.umec), 0n);
if (BigInt(bal.amount) < totalNeeded + 50_000n) {
  throw new Error(
    `Insufficient balance: have ${formatMec(bal.amount)}, need at least ${formatMec(totalNeeded + 50_000n)}`,
  );
}

console.log(`Funding ${transfers.length} separated wallets (${formatMec(totalNeeded)} total):`);
for (const t of transfers) console.log(`  - ${t.label}: ${t.to} <- ${formatMec(t.umec)}`);

const res = await send(client, deployer, msgs, "HumanLoop mainnet role-separation funding");
if (res.code !== 0) throw new Error(`funding tx failed: ${res.rawLog}`);
record("mainnet: fund separated role wallets", res, {
  transfers: transfers.map((t) => ({ label: t.label, to: t.to, umec: t.umec })),
});
console.log(`Funded ✓ tx ${res.transactionHash}`);
