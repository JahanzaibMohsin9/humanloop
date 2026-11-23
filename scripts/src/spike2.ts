// Spike 2: local test server for the wallet spike page.
//   npm run spike2   → open http://localhost:5173 in the browser that has the wallet
//
// The page reports what the wallet injects, its key type, and an ADR-36
// signature over a real HumanLoop enrollment payload. This server verifies the
// signature two ways: deriving the address from the returned pubkey, and
// asking the did-probe contract on chain (`verify_adr36`). Results are
// appended to demo/spike2_wallet.json.
import http from "node:http";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { pubkeyToAddress } from "@cosmjs/amino";
import { Random, Secp256k1 } from "@cosmjs/crypto";
import { toBase64, toHex, toUtf8 } from "@cosmjs/encoding";
import { PREFIX, ROOT_DIR } from "./config.js";
import { contractAddress, queryClient } from "./chain.js";

const PORT = 5173;
const PAGE = path.join(ROOT_DIR, "spikes", "wallet", "index.html");
const RESULTS = path.join(ROOT_DIR, "demo", "spike2_wallet.json");
const humanloop = contractAddress("humanloop");
const probe = contractAddress("did_probe");
const q = await queryClient();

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

async function verify(data: any) {
  const pk = data?.result?.pub_key;
  const out: Record<string, unknown> = { pub_key_type: pk?.type };
  try {
    const derived = pubkeyToAddress({ type: "tendermint/PubKeySecp256k1", value: pk.value }, PREFIX);
    out.derived = derived;
    out.derived_matches = derived === data.address;
  } catch (e) {
    out.derive_error = String(e);
  }
  try {
    const r = await q.queryContractSmart(probe, {
      verify_adr36: {
        signer: data.address,
        pubkey: pk.value,
        data: toBase64(toUtf8(data.payload)),
        signature: data.result.signature,
      },
    });
    out.contract_ok = r.ok;
    out.contract_error = r.error ?? undefined;
  } catch (e) {
    out.contract_ok = false;
    out.contract_error = String(e);
  }
  return out;
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", `http://localhost:${PORT}`);
    if (req.method === "GET" && url.pathname === "/") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      return res.end(readFileSync(PAGE));
    }
    if (req.method === "GET" && url.pathname === "/payload") {
      const c = await q.queryContractSmart(humanloop, { campaign: { cid: 1 } });
      const session = await Secp256k1.makeKeypair(Random.getBytes(32));
      const sessionPubkey = toBase64(Secp256k1.compressPubkey(session.pubkey));
      const { payload } = await q.queryContractSmart(humanloop, {
        enroll_payload: {
          cid: 1,
          session_pubkey: sessionPubkey,
          terms_hash: c.terms_hash,
          nonce: toHex(Random.getBytes(8)),
          expiry: Math.floor(Date.now() / 1000) + 600,
        },
      });
      return json(res, { payload, session_pubkey: sessionPubkey });
    }
    if (req.method === "POST" && url.pathname === "/report") {
      const { step, data } = await body(req);
      const entry: Record<string, unknown> = { at: new Date().toISOString(), step, data };
      let reply: Record<string, unknown> = { ok: true };
      if (step === "connect") {
        reply.note = data.algo === "secp256k1"
          ? "Cosmos-style key (secp256k1): matches what the contract expects."
          : `Key algorithm is "${data.algo}". The contract expects Cosmos secp256k1; check the signing step.`;
      }
      if (step === "signArbitrary") {
        entry.verify = await verify(data);
        reply.verify = entry.verify;
      }
      append(entry);
      console.log(`[${step}]`, JSON.stringify(step === "signArbitrary" ? entry.verify : data));
      return json(res, reply);
    }
    res.writeHead(404).end();
  } catch (e) {
    console.error(e);
    json(res, { error: String(e) });
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`wallet spike: open http://localhost:${PORT} in Chrome (the browser with the wallet)`);
});
