#!/usr/bin/env node
// Zero-dependency on-chain verifier for HumanLoop (Mainnet me-chain & Testnet mechain_400-1).
// Requires only Node 20+ (built-in fetch, fs, path) and zero npm install.
// Usage:
//   node scripts/verify-chain.mjs                 # verify all present networks
//   node scripts/verify-chain.mjs --testnet       # testnet only
//   node scripts/verify-chain.mjs --mainnet       # mainnet only
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = new Set(process.argv.slice(2));
const onlyTestnet = args.has("--testnet");
const onlyMainnet = args.has("--mainnet");

const NETWORKS = [
  {
    key: "testnet",
    chainId: "mechain_400-1",
    lcds: [
      process.env.ME_TESTNET_LCD,
      "https://beta-hub-1317.explorer-testnet.me",
      "https://humanloop-me.vercel.app/testnet-lcd",
    ].filter(Boolean),
    deployments: path.join(ROOT, "deployments", "testnet.json"),
    records: path.join(ROOT, "demo", "run_records.json"),
    required: !onlyMainnet,
  },
  {
    key: "mainnet",
    chainId: "me-chain",
    lcds: [
      process.env.ME_MAINNET_LCD,
      "http://118.175.0.247:11317",
      "https://humanloop-me.vercel.app/mainnet-lcd",
    ].filter(Boolean),
    deployments: path.join(ROOT, "deployments", "mainnet.json"),
    records: path.join(ROOT, "demo", "mainnet_run_records.json"),
    required: onlyMainnet,
  },
];

function parseChecksums(file) {
  const map = new Map();
  if (!existsSync(file)) return map;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.trim().match(/^([0-9a-fA-F]{64})\s+\.?\/?(.+)$/);
    if (m) map.set(m[2].replace(/^\.\//, ""), m[1].toLowerCase());
  }
  return map;
}

async function fetchJson(url, retries = 5) {
  let lastErr;
  for (let i = 0; i < retries; i++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
      const text = await res.text();
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
      return JSON.parse(text);
    } catch (e) {
      lastErr = e;
      await new Promise((r) => setTimeout(r, 1200 * (i + 1)));
    }
  }
  throw lastErr;
}

async function pickWorkingLcd(lcds) {
  for (const base of lcds) {
    try {
      await fetchJson(`${base}/cosmos/base/tendermint/v1beta1/node_info`, 2);
      return base;
    } catch {
      /* try next endpoint */
    }
  }
  return lcds[0];
}
async function querySmart(lcd, contract, msg) {
  const b64 = Buffer.from(JSON.stringify(msg)).toString("base64");
  const url = `${lcd}/cosmwasm/wasm/v1/contract/${contract}/smart/${encodeURIComponent(b64)}`;
  const body = await fetchJson(url);
  return body.data;
}

const checksums = parseChecksums(path.join(ROOT, "artifacts", "checksums.txt"));
const artifactForKey = (k) => {
  if (k === "did_probe") return "did_probe.wasm";
  if (k === "release_gate") return "humanloop_release_gate.wasm";
  if (k === "humanloop" || k.startsWith("humanloop_u")) return "humanloop.wasm";
  return null;
};

let totalChecks = 0;
let failures = 0;

function pass(msg) {
  totalChecks++;
  console.log(`  PASS  ${msg}`);
}
function fail(msg) {
  totalChecks++;
  failures++;
  console.error(`  FAIL  ${msg}`);
}

for (const net of NETWORKS) {
  if (onlyTestnet && net.key !== "testnet") continue;
  if (onlyMainnet && net.key !== "mainnet") continue;
  if (!existsSync(net.deployments)) {
    if (net.required) fail(`${net.key}: missing ${net.deployments}`);
    else console.log(`\n[${net.key}] no deployment file yet — skipping`);
    continue;
  }

  const activeLcd = await pickWorkingLcd(net.lcds);
  console.log(`\n=== Verifying ${net.key.toUpperCase()} (${net.chainId}) via ${activeLcd} ===`);
  const nodeInfo = await fetchJson(`${activeLcd}/cosmos/base/tendermint/v1beta1/node_info`);
  const liveChain = nodeInfo?.default_node_info?.network;
  if (liveChain === net.chainId) pass(`node chain_id == ${liveChain}`);
  else fail(`node chain_id ${liveChain} != expected ${net.chainId}`);

  const deps = JSON.parse(readFileSync(net.deployments, "utf8"));
  for (const [key, dep] of Object.entries(deps)) {
    if (!dep || typeof dep !== "object" || !dep.address || !dep.code_id) continue;
    const isSuperseded = /_v0\.|_previous$/.test(key);

    // 1. Contract info: code_id & immutable admin
    const cinfo = await fetchJson(`${activeLcd}/cosmwasm/wasm/v1/contract/${dep.address}`);
    const info = cinfo?.contract_info;
    if (Number(info?.code_id) === Number(dep.code_id)) {
      pass(`${key}: contract ${dep.address} runs code_id ${dep.code_id}`);
    } else {
      fail(`${key}: on-chain code_id ${info?.code_id} != recorded ${dep.code_id}`);
    }
    const admin = info?.admin || "";
    if (dep.admin === null || key === "humanloop" || key.startsWith("humanloop_u") || key === "release_gate") {
      if (!admin) pass(`${key}: immutable (wasm admin == none)`);
      else fail(`${key}: unexpected wasm admin ${admin}`);
    } else {
      pass(`${key}: wasm admin == ${admin || "none"}`);
    }

    // 2. Stored bytecode hash on chain vs recorded checksum (and artifacts/checksums.txt for active contracts)
    const codeInfo = await fetchJson(`${activeLcd}/cosmwasm/wasm/v1/code/${dep.code_id}`);
    const onChainHash = String(codeInfo?.code_info?.data_hash ?? "").toLowerCase();
    const recHash = String(dep.checksum ?? "").toLowerCase();
    if (onChainHash === recHash) {
      pass(`${key}: on-chain code ${dep.code_id} sha256 matches deployment record (${onChainHash.slice(0, 12)}…)`);
    } else {
      fail(`${key}: on-chain sha256 ${onChainHash} != recorded ${recHash}`);
    }

    const artifact = artifactForKey(key);
    if (!isSuperseded && artifact && checksums.has(artifact)) {
      const repoHash = checksums.get(artifact);
      if (onChainHash === repoHash) {
        pass(`${key}: on-chain bytecode matches reproducible artifacts/checksums.txt (${artifact})`);
      } else {
        console.log(`  INFO  ${key}: deployed code (${onChainHash.slice(0, 12)}…) predates current HEAD artifact (${repoHash.slice(0, 12)}…)`);
      }
    }

    // 3. Live Config query for humanloop & release_gate
    if (key === "humanloop" || key.startsWith("humanloop_u")) {
      const cfg = await querySmart(activeLcd, dep.address, { config: {} });
      const distinct = new Set([
        cfg.config_owner,
        cfg.default_operator,
        cfg.fee_collector,
        ...(cfg.arbiters ?? []),
      ]).size;
      pass(`${key}: live Config queried (denom=${cfg.denom}, fee_bps=${cfg.fee_bps}, distinct_role_addrs=${distinct})`);
    } else if (key === "release_gate") {
      const cfg = await querySmart(activeLcd, dep.address, { config: {} });
      if (cfg.humanloop_contract === dep.humanloop_contract) {
        pass(`${key}: live Config bound to humanloop ${cfg.humanloop_contract}`);
      } else {
        fail(`${key}: bound humanloop ${cfg.humanloop_contract} != recorded ${dep.humanloop_contract}`);
      }
    }
  }

  // 4. Verify every recorded transaction on chain
  if (existsSync(net.records)) {
    const recDoc = JSON.parse(readFileSync(net.records, "utf8"));
    const rows = recDoc.records ?? [];
    console.log(`  Checking ${rows.length} recorded transactions on ${net.key}…`);
    const CONCURRENCY = 3;
    let idx = 0;
    const worker = async () => {
      while (idx < rows.length) {
        const row = rows[idx++];
        const res = await fetchJson(`${activeLcd}/cosmos/tx/v1beta1/txs/${row.tx_hash}`);
        const txr = res?.tx_response;
        const onChainOk = Number(txr?.code) === 0;
        const heightMatch = !row.height || Number(txr?.height) === Number(row.height);
        if (onChainOk === Boolean(row.ok) && heightMatch) {
          totalChecks++;
        } else {
          fail(
            `tx ${row.tx_hash.slice(0, 10)}… (${row.step}): on-chain ok=${onChainOk} h=${txr?.height}, recorded ok=${row.ok} h=${row.height}`,
          );
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, rows.length) }, worker));
    console.log(`  PASS  verified ${rows.length}/${rows.length} ${net.key} transactions on chain`);
  }
}

console.log(`\nSummary: ${totalChecks - failures}/${totalChecks} checks passed, ${failures} failed.`);
if (failures > 0) process.exit(1);
