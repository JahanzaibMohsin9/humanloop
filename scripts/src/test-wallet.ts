// Test wallet for scripted demo recordings. It stands in for the Meta Earth
// Wallet extension, which a script cannot drive (it needs the user's password
// and its own pop-ups). Listens on 127.0.0.1 only and signs with the testnet
// keys in scripts/.env. Every transaction is real (Meta Earth testnet) and
// is written to demo/run_records.json, labelled as a test-wallet transaction.
//
//   npm run test-wallet            → http://127.0.0.1:8799
//
//   GET  /accounts                 { name: address } for the known test keys
//   POST /tx  { address, contract, msg, funds?, memo? }   (msg and funds are JSON strings,
//             as the Meta Earth Wallet's requestTransaction takes them) → { txHash } or { code, message }
import { createServer } from "node:http";
import { toUtf8 } from "@cosmjs/encoding";
import { MsgExecuteContract } from "cosmjs-types/cosmwasm/wasm/v1/tx";
import { record, send, signingClient, walletFor } from "./chain.js";

const KEYS = ["deployer", "worker_b", "worker_c", "worker_low", "demo_unverified"];
const PORT = Number(process.env.TEST_WALLET_PORT ?? 8799);

const accounts: Record<string, string> = {};
for (const name of KEYS) {
  try {
    accounts[name] = (await walletFor(name)).address;
  } catch {
    /* key not configured */
  }
}
const nameOf = (address: string) => Object.entries(accounts).find(([, a]) => a === address)?.[0];

function describe(msg: Record<string, unknown>): string {
  return Object.keys(msg)[0] ?? "contract call";
}

async function execute(body: { address: string; contract: string; msg: string; funds?: string; memo?: string }) {
  const name = nameOf(body.address);
  if (!name) return { code: "UNKNOWN_ACCOUNT", message: `not a test key: ${body.address}` };
  const msg = JSON.parse(body.msg) as Record<string, unknown>;
  const funds = body.funds ? (JSON.parse(body.funds) as { denom: string; amount: string }[]) : [];
  const { client, address } = await signingClient(name);
  const m = {
    typeUrl: "/cosmwasm.wasm.v1.MsgExecuteContract",
    value: MsgExecuteContract.fromPartial({ sender: address, contract: body.contract, msg: toUtf8(JSON.stringify(msg)), funds }),
  };
  try {
    const res = await send(client, address, [m], body.memo ?? "HumanLoop");
    if (res.code !== 0) return { code: "TX_FAILED", message: res.rawLog ?? "failed" };
    record(`test wallet (demo recording): ${name} sends ${describe(msg)}`, res, { contract: body.contract, msg });
    return { txHash: res.transactionHash };
  } catch (e) {
    // Like the Meta Earth Wallet: a contract refusal surfaces as a failed fee estimate.
    return { code: "TX_GAS_ESTIMATE_FAILED", message: e instanceof Error ? e.message : String(e) };
  }
}

const server = createServer(async (req, res) => {
  const origin = req.headers.origin ?? "";
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
    res.setHeader("access-control-allow-origin", origin);
    res.setHeader("access-control-allow-headers", "content-type");
  }
  if (req.method === "OPTIONS") return res.end();
  const reply = (code: number, body: unknown) => {
    res.statusCode = code;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(body));
  };
  try {
    if (req.method === "GET" && req.url === "/accounts") return reply(200, accounts);
    if (req.method === "POST" && req.url === "/tx") {
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const body = JSON.parse(raw);
      const out = await execute(body);
      console.log(`${nameOf(body.address) ?? body.address}: ${"txHash" in out ? `✓ ${out.txHash}` : `✗ ${out.code} ${out.message}`}`);
      return reply(200, out);
    }
    reply(404, { error: "not found" });
  } catch (e) {
    reply(500, { code: "ERROR", message: e instanceof Error ? e.message : String(e) });
  }
});
server.listen(PORT, "127.0.0.1", () => console.log(`test wallet on http://127.0.0.1:${PORT} · ${JSON.stringify(accounts)}`));
