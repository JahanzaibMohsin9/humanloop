// Read only. The offline path deliberately makes no HTTP requests.
import { readFileSync } from "node:fs";
import {
  changeVote,
  matchesExport,
  readOnChain,
  tallyPreferences,
  TESTNET,
  verifiedExport,
  verifyBundle,
  type AuditBundle,
  type OnChain,
} from "@humanloop/proofs";

const read = (path: string) => JSON.parse(readFileSync(new URL("../../" + path, import.meta.url), "utf8"));
const contract = read("deployments/testnet.json").humanloop.address;
const snapshot = read("packages/proofs/test-vectors/campaign7.json");
const base = process.env.HL_API || "https://35-247-188-241.sslip.io";
const offline = process.argv.includes("--offline");
const ids = process.argv.includes("--all") ? [7, 3, 4, 8, 11] : [7];
async function get(path: string) {
  const r = await fetch(base + path, { signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(path + " returned " + r.status);
  return r.text();
}

function check(cid: number, chain: OnChain, bundle: AuditBundle, legacy?: string) {
  if (chain.source?.contract !== contract || chain.source.chain_id !== TESTNET.chainId || chain.campaign.id !== cid)
    throw new Error("Unexpected contract, network or campaign");
  const r = verifyBundle(bundle, chain);
  if (!r.ok) throw new Error(r.problems.join("\n"));
  const file = verifiedExport(bundle, chain);
  if (legacy !== undefined && !matchesExport(file, legacy)) throw new Error("Coordinator export differs from signed preferences.");
  const tally = tallyPreferences(bundle, chain);
  const edit = changeVote(bundle, chain, tally.systems[0]?.id);
  if (edit.report.ok || !edit.report.problems.some((p) => p.includes("bad answer signature")))
    throw new Error("Edited vote was not detected");
  if (verifyBundle({ ...bundle, gold: null }, chain).ok) throw new Error("Missing reveal was not detected");
  console.log(
    "\nCampaign " +
      cid +
      " | " +
      r.checks.length +
      " checks passed | " +
      r.labels +
      (r.labels === 1 ? " label | " : " labels | ") +
      r.humans +
      (r.humans === 1 ? " credited testnet ME ID" : " credited testnet ME IDs"),
  );
  console.log("✓ Signed answers, receipts, accepted batches, certificate and quality key");
  console.log(
    "✓ Reconstructed " +
      file.count +
      (file.count === 1 ? " training row" : " training rows") +
      (legacy === undefined ? "" : " and matched the hosted export") +
      " · SHA-256 " +
      file.digest,
  );
  console.log("✓ Detected missing reveal and edited answer", edit.before, "→", edit.after);
  if (tally.systems.length)
    console.log(
      "Original votes",
      tally.systems.map((s) => s.wins).join(" / "),
      "· rejected copy",
      edit.tally.systems.map((s) => s.wins).join(" / "),
    );
}

try {
  console.log("HumanLoop · " + TESTNET.chainId + " · " + contract);
  if (offline) {
    console.log("OFFLINE · recorded data only · observed block " + snapshot.height + " · " + snapshot.blockTime);
    check(7, snapshot.chain, snapshot.bundle);
  } else {
    console.log("LIVE · " + TESTNET.lcd);
    for (const cid of ids) {
      const path = "/api/campaigns/" + cid;
      const [chain, json, legacy] = await Promise.all([
        readOnChain({ ...TESTNET, contract }, cid, (url) => fetch(url, { signal: AbortSignal.timeout(15000) })),
        get(path + "/audit.json"),
        get(path + "/export.jsonl"),
      ]);
      check(cid, chain, JSON.parse(json), legacy);
    }
  }
  console.log("\nVERIFICATION PASSED");
} catch (e) {
  console.error("VERIFICATION FAILED", e instanceof Error ? e.message : e);
  if (!offline) console.error("To replay the saved records separately, use npm run judge:offline");
  process.exitCode = 1;
}
