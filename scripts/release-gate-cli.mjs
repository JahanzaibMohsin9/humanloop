#!/usr/bin/env node
// Zero-dependency CI/CD Model Release Gate CLI for HumanLoop on Meta Earth.
// Verifies a campaign's on-chain Certificate (and optionally a humanloop-release-gate
// Approval record) directly against an ME Network LCD node. Exits 0 on PASS, 1 on BLOCK.
//
// Examples:
//   node scripts/release-gate-cli.mjs --network testnet --cid 7 --min-humans 2 --min-labels 8
//   node scripts/release-gate-cli.mjs --network testnet --cid 7 --min-humans 3 --min-labels 40   # blocks!
//   node scripts/release-gate-cli.mjs --network mainnet --release-id me-assistant-v2 --cid 1
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function arg(flag, fallback = undefined) {
  const i = process.argv.indexOf(flag);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : fallback;
}

const network = (arg("--network", "testnet") ?? "testnet").toLowerCase();
const cid = Number(arg("--cid", "0"));
const releaseId = arg("--release-id");
const minHumans = Number(arg("--min-humans", "1"));
const minLabels = Number(arg("--min-labels", "1"));
const minKyc = Number(arg("--min-kyc", "2"));
const maxRejectionBps = Number(arg("--max-rejection-bps", "2500"));
const maxShareBps = Number(arg("--max-share-bps", "10000"));
const requireGold = arg("--require-gold", "true") !== "false";

const lcd =
  arg("--lcd") ??
  (network === "mainnet"
    ? process.env.ME_MAINNET_LCD ?? "http://118.175.0.247:11317"
    : process.env.ME_TESTNET_LCD ?? "https://beta-hub-1317.explorer-testnet.me");

const depFile = path.join(ROOT, "deployments", `${network}.json`);
const deps = existsSync(depFile) ? JSON.parse(readFileSync(depFile, "utf8")) : {};
const hlContract = arg("--contract") ?? deps?.humanloop?.address;
const gateContract = arg("--gate-contract") ?? deps?.release_gate?.address;

if (!hlContract) {
  console.error(`BLOCKED: no humanloop contract address for network "${network}".`);
  process.exit(1);
}

async function querySmart(contract, msg) {
  const b64 = Buffer.from(JSON.stringify(msg)).toString("base64");
  const url = `${lcd}/cosmwasm/wasm/v1/contract/${contract}/smart/${encodeURIComponent(b64)}`;
  let lastErr;
  for (let i = 0; i < 4; i++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
      const text = await res.text();
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
      return JSON.parse(text).data;
    } catch (e) {
      lastErr = e;
      await new Promise((r) => setTimeout(r, 800 * (i + 1)));
    }
  }
  throw lastErr;
}

const failures = [];

if (releaseId && gateContract) {
  const rec = await querySmart(gateContract, { release: { release_id: releaseId } });
  if (!rec) {
    failures.push(`on-chain release "${releaseId}" not found in ${gateContract}`);
  } else {
    console.log(`On-chain release gate (${gateContract}): status=${rec.status}, model=${rec.model_name}`);
    if (cid > 0) {
      const elig = await querySmart(gateContract, {
        check_eligibility: { release_id: releaseId, cid },
      });
      if (!elig.eligible) {
        for (const f of elig.failures ?? []) failures.push(`on-chain policy: ${f}`);
      } else {
        console.log(`  PASS  on-chain CheckEligibility(release="${releaseId}", cid=${cid}) == eligible`);
      }
    } else if (rec.status !== "approved") {
      failures.push(`on-chain release status is "${rec.status}", not "approved"`);
    }
  }
}

if (cid > 0) {
  const cert = await querySmart(hlContract, { certificate: { cid } });
  if (!cert) {
    failures.push(`campaign ${cid} has no on-chain Certificate yet`);
  } else {
    console.log(
      `Certificate #${cid} (${network}): humans=${cert.n_unique_humans}, labels=${cert.n_labels}, kyc>=${cert.min_kyc_level}, rej=${cert.rejection_rate_bps}bps, gold_revealed=${cert.gold_revealed}, force_closed=${cert.force_closed}`,
    );
    if (cert.n_unique_humans < minHumans)
      failures.push(`unique_humans ${cert.n_unique_humans} < required ${minHumans}`);
    if (cert.n_labels < minLabels)
      failures.push(`labels ${cert.n_labels} < required ${minLabels}`);
    if (cert.min_kyc_level < minKyc)
      failures.push(`min_kyc_level ${cert.min_kyc_level} < required ${minKyc}`);
    if (cert.rejection_rate_bps > maxRejectionBps)
      failures.push(`rejection_rate_bps ${cert.rejection_rate_bps} > max ${maxRejectionBps}`);
    if (cert.n_labels > 0) {
      const shareBps = Math.floor((cert.max_labels_per_human * 10000) / cert.n_labels);
      if (shareBps > maxShareBps)
        failures.push(`single_human_share_bps ${shareBps} > max ${maxShareBps}`);
    }
    if (requireGold && !cert.gold_revealed)
      failures.push("gold set not revealed on chain");
    if (cert.force_closed)
      failures.push("campaign was force-closed");
    if (!cert.dataset_root)
      failures.push("missing dataset_root");
  }
}

if (failures.length) {
  console.error(`\nRELEASE BLOCKED (${failures.length} failure${failures.length === 1 ? "" : "s"}):`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}

console.log("\nRELEASE APPROVED: all on-chain HumanLoop certificate invariants passed.");
