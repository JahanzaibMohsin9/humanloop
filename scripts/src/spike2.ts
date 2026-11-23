// Spike 2: local test server for the wallet spike page.
//   npm run spike2   → open http://localhost:5173 in the browser that has the wallet
//
// The Meta Earth Wallet (window.meWallet, v3.5.10) has no message signing; it
// signs and broadcasts transactions (`requestTransaction`). The page uses it
// to create a campaign (requester) and to self-enroll (worker, `Enroll`). This
// server builds the contract messages, then looks every returned tx up on
// chain (result, signer key type). Results go to demo/spike2_wallet.json.
import http from "node:http";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { Random, Secp256k1 } from "@cosmjs/crypto";
import { toBase64, toHex } from "@cosmjs/encoding";
import { DENOM, LCD, ROOT_DIR, SCRIPTS_DIR } from "./config.js";
import { contractAddress, queryClient } from "./chain.js";

const PORT = 5173;
const PAGE = path.join(ROOT_DIR, "spikes", "wallet", "index.html");
const RESULTS = path.join(ROOT_DIR, "demo", "spike2_wallet.json");
const humanloop = contractAddress("humanloop");
const q = await queryClient();
const sha256 = (data: Uint8Array | string) => createHash("sha256").update(data).digest();

const SPIKE_TERMS =
  "HumanLoop wallet-spike campaign terms v0. Enrollment and payouts are permanently public on-chain; " +
  "each row is attributable to your ME DID and wallet. Testnet only.";

function append(entry: unknown) {
  const all = existsSync(RESULTS) ? JSON.parse(readFileSync(RESULTS, "utf8")) : [];
  all.push(entry);
  writeFileSync(RESULTS, JSON.stringify(all, null, 2) + "\n");
}

async function body(req: http.IncomingMessage): Promise<any> {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  return JSON.parse(raw || "{}");
}

function json(res: http.ServerResponse, value: unknown) {
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify(value));
}

/** Waits for a tx to be indexed, then summarizes it. */
async function lookupTx(hash: string) {
  for (let i = 0; i < 15; i++) {
    const r = await fetch(`${LCD}/cosmos/tx/v1beta1/txs/${hash}`);
    if (r.ok) {
      const { tx, tx_response: t } = await r.json();
      const signer = tx?.auth_info?.signer_infos?.[0];
      const wasmAttr = (key: string) =>
        t.events
          ?.filter((e: any) => e.type === "wasm")
          .flatMap((e: any) => e.attributes)
          .find((a: any) => a.key === key)?.value;
      return {
        hash,
        code: t.code,
        raw_log: t.raw_log,
        height: t.height,
        gas_used: t.gas_used,
        fee: tx?.auth_info?.fee?.amount,
        signer_key_type: signer?.public_key?.["@type"],
        sign_mode: signer?.mode_info?.single?.mode,
        cid: wasmAttr("cid"),
        action: wasmAttr("action"),
      };
    }
    await new Promise((ok) => setTimeout(ok, 2000));
  }
  return { hash, error: "not found on chain after 30 s" };
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", `http://localhost:${PORT}`);
    if (req.method === "GET" && url.pathname === "/") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      return res.end(readFileSync(PAGE));
    }
    if (req.method === "GET" && url.pathname === "/me/create-msg") {
      const cfg = await q.queryContractSmart(humanloop, { config: {} });
      const tasks = 5;
      const reward = 1000n;
      const base = reward * BigInt(tasks);
      const total = base + (base * BigInt(cfg.fee_bps)) / 10_000n;
      const now = Math.floor(Date.now() / 1000);
      const day = 86_400;
      const salt = randomBytes(16);
      const goldFileHash = sha256("spike gold file: no gold rows");
      const msg = {
        create_campaign: {
          campaign: {
            task_type: "preference",
            title: "Wallet spike: created from the Meta Earth Wallet",
            item_root: toHex(sha256("spike items v0")),
            spec_uri: "https://github.com/JahanzaibMohsin9/humanloop",
            terms_hash: toHex(sha256(SPIKE_TERMS)),
            terms_uri: "inline:spike-terms-v0",
            license_id: "CC-BY-4.0",
            assignee: "HumanLoop testnet",
            reward_per_task: reward.toString(),
            max_tasks: tasks,
            max_tasks_per_worker: tasks,
            min_kyc_level: 2,
            timing: { deadline: now + 7 * day, proposal_grace: day, settlement_window: 3_600, resolve_timeout: day, grace: 3 * day },
            challenge_bond_bps: 1_000,
            gold_commitment: toHex(sha256(Buffer.concat([salt, goldFileHash]))),
          },
        },
      };
      const dir = path.join(SCRIPTS_DIR, ".secrets");
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        path.join(dir, `spike-campaign-${now}.json`),
        JSON.stringify({ requester: url.searchParams.get("address"), gold_salt: toHex(salt), gold_file_hash: toHex(goldFileHash) }, null, 2),
      );
      return json(res, { contract: humanloop, msg, funds: [{ denom: DENOM, amount: total.toString() }] });
    }
    if (req.method === "GET" && url.pathname === "/me/enroll-msg") {
      const cid = Number(url.searchParams.get("cid") ?? 1);
      const c = await q.queryContractSmart(humanloop, { campaign: { cid } });
      // In the app the browser makes and keeps this key; here it is throwaway.
      const session = await Secp256k1.makeKeypair(Random.getBytes(32));
      const msg = {
        enroll: { cid, session_pubkey: toBase64(Secp256k1.compressPubkey(session.pubkey)), terms_hash: c.terms_hash },
      };
      return json(res, { contract: humanloop, msg });
    }
    if (req.method === "POST" && url.pathname === "/report") {
      const { step, data } = await body(req);
      const entry: Record<string, unknown> = { at: new Date().toISOString(), step, data };
      const reply: Record<string, unknown> = { ok: true };
      const hash = data?.result?.txHash;
      if (typeof hash === "string" && hash) {
        entry.tx = await lookupTx(hash);
        reply.tx = entry.tx;
      }
      append(entry);
      console.log(`[${step}]`, JSON.stringify(entry.tx ?? data).slice(0, 1500));
      return json(res, reply);
    }
    res.writeHead(404).end();
  } catch (e) {
    console.error(e);
    json(res, { error: String(e) });
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`wallet spike: open http://localhost:${PORT} (contract ${humanloop})`);
});
