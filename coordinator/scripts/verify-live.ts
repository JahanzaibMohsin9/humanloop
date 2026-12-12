// Verifies a closed campaign the way a buyer would: download the published
// audit bundle from the coordinator, read the on-chain record straight from a
// Meta Earth node (not from the coordinator), then run the shared verifier.
// With --tamper, it also flips one answer and expects the check to fail.
//   npx tsx scripts/verify-live.ts <cid> [coordinator url] [--tamper] [--lcd <url>] [--contract <me1…>]
import { readFileSync } from "node:fs";
import { TESTNET, readOnChain, verifyBundle } from "@humanloop/proofs";

const argv = process.argv.slice(2);
const opt = (name: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv.splice(i, 2)[1] : undefined;
};
const lcd = opt("lcd") ?? TESTNET.lcd;
const contract =
  opt("contract") ?? JSON.parse(readFileSync(new URL("../../deployments/testnet.json", import.meta.url), "utf8")).humanloop.address;
const args = argv.filter((a) => a !== "--tamper");
const tamper = argv.includes("--tamper");
const cid = Number(args[0]);
const base = args[1] ?? "http://127.0.0.1:8787";
if (!Number.isSafeInteger(cid) || cid < 1) throw new Error("usage: verify-live.ts <cid> [coordinator url] [--tamper]");

const get = async (p: string) => {
  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await fetch(`${base}${p}`);
      if (r.ok) return r.json();
      const body = await r.text();
      lastErr = new Error(`${p}: ${r.status} ${body}`);
      if (r.status < 500) break;
    } catch (e) {
      lastErr = e;
    }
    await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
  }
  throw lastErr;
};
const [bundle, chain] = await Promise.all([get(`/api/campaigns/${cid}/audit.json`), readOnChain({ lcd, contract, chainId: TESTNET.chainId }, cid)]);
console.log(`chain data read from ${lcd} (contract ${contract}), not from the coordinator`);
const report = verifyBundle(bundle, chain);
console.log(JSON.stringify({ ok: report.ok, rows: report.rows, labels: report.labels, humans: report.humans, problems: report.problems }, null, 2));
for (const c of report.checks) console.log(`${c.ok ? "✓" : "✗"} ${c.name}${c.detail ? `: ${c.detail}` : ""}`);
let ok = report.ok;

if (tamper) {
  // Flip the chosen reply of the first real row; every honest check above must now catch it.
  const forged = structuredClone(bundle);
  const row = forged.batches.flatMap((b: any) => b.rows).find((r: any) => !r.gold);
  const ids: string[] = row.answer.displayed_order;
  row.answer.chosen_id = ids.find((id) => id !== row.answer.chosen_id);
  const t = verifyBundle(forged, chain);
  console.log(`\ntamper test (one answer changed): ${t.ok ? "NOT DETECTED" : "detected"}`);
  for (const p of t.problems) console.log(`  ✗ ${p}`);
  ok &&= !t.ok;
}
// Let open sockets close instead of calling process.exit (avoids a libuv assert on Windows).
process.exitCode = ok ? 0 : 1;
