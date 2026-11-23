// Shows balance and ME ID for every key in scripts/.env, plus any addresses
// passed as arguments.   npm run status [-- me1... me1...]
import { DirectSecp256k1HdWallet } from "@cosmjs/proto-signing";
import { DENOM, LCD, PREFIX, formatMec } from "./config.js";

async function lcd(pathname: string) {
  const res = await fetch(`${LCD}${pathname}`);
  return (await res.json()) as Record<string, any>;
}

async function describe(label: string, address: string) {
  const [bal, did] = await Promise.all([
    lcd(`/cosmos/bank/v1beta1/balances/${address}/by_denom?denom=${DENOM}`),
    lcd(`/metaearth/did/did?address=${address}`),
  ]);
  const amount = bal.balance?.amount ?? "0";
  let me: string;
  if (did.info) {
    const i = did.info;
    const canonical = i.address === address ? "canonical" : `STALE → ${i.address}`;
    me = `DID ${i.did} · ${String(i.kycLevel).trim()} · ${String(i.status).trim()} · ${canonical}`;
  } else {
    me = "no ME ID";
  }
  console.log(`${label.padEnd(18)} ${address}  ${formatMec(amount).padStart(14)}  ${me}`);
}

const named = Object.entries(process.env).filter(([k, v]) => k.endsWith("_MNEMONIC") && v?.trim());
for (const [k, mnemonic] of named) {
  const w = await DirectSecp256k1HdWallet.fromMnemonic(mnemonic!.trim(), { prefix: PREFIX });
  const [{ address }] = await w.getAccounts();
  await describe(k.replace(/_MNEMONIC$/, "").toLowerCase(), address);
}
for (const a of process.argv.slice(2)) await describe("(arg)", a);
if (!named.length && process.argv.length <= 2) console.log("No keys yet: npm run keygen -- deployer");
