// Pre-seeded campaign for the hosted app: an open campaign judges can work on
// right away. Talks to a running coordinator over HTTP, exactly like the web
// app, and signs the funding transaction with a local testnet key.
//
//   npm run seed -- create --url https://<host> [--key deployer] [--until 2027-01-20 | --hours 2]
//                          [--spec demo/seed-campaign.json] [--label "..."] [--dry-run]
//   npm run seed -- close <cid> --url https://<host> [--key deployer]
//   npm run seed -- challenge <cid> <round> <index> <row,row> "<reason>" --url https://<host> [--key deployer]
//     (requester challenges rows of a pending batch, posting the bond the contract requires)
//
// Campaign content: demo/seed-campaign.json, or the file given with --spec. The requester token (needed to
// close) is saved in scripts/.secrets/, which is gitignored.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { toUtf8 } from "@cosmjs/encoding";
import { MsgExecuteContract } from "cosmjs-types/cosmwasm/wasm/v1/tx";
import { ROOT_DIR, SCRIPTS_DIR, formatMec, txLink } from "./config.js";
import { queryClient, record, send, signingClient } from "./chain.js";

const [cmd, ...args] = process.argv.slice(2);
const opt = (name: string, fallback?: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const has = (name: string) => args.includes(`--${name}`);
const url = (opt("url") ?? "").replace(/\/$/, "");
const keyName = opt("key", "deployer")!;
const SECRETS = path.join(SCRIPTS_DIR, ".secrets");
const label = opt("label", "pre-seeded demo campaign")!;

const TERMS = `HumanLoop campaign terms

1. You compare AI-generated replies and pick the better one. Each answer is signed with a key created for this campaign in your browser.
2. You are paid the stated reward per accepted task, in MEC, by the HumanLoop contract after each review window. Answers that fail the published quality checks (hidden check questions, a minimum time per task) are not paid.
3. Enrollment and payouts are permanently public on-chain; each row is attributable to your ME ID and wallet.
4. Your answers are licensed to the assignee under the license stated on the campaign page, and may be published as a dataset.
5. Testnet only: no real money is involved.`;

async function api<T>(method: string, p: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  for (let i = 0; ; i++) {
    const res = await fetch(`${url}${p}`, {
      method,
      headers: { ...(body ? { "content-type": "application/json" } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    if (res.ok) return JSON.parse(text) as T;
    if (res.status >= 500 && i < 4) {
      await new Promise((r) => setTimeout(r, 3000));
      continue;
    }
    throw new Error(`${method} ${p}: ${res.status} ${text}`);
  }
}

async function execute(contract: string, msg: unknown, funds: { denom: string; amount: string }[], memo: string) {
  const { client, address } = await signingClient(keyName);
  const m = {
    typeUrl: "/cosmwasm.wasm.v1.MsgExecuteContract",
    value: MsgExecuteContract.fromPartial({ sender: address, contract, msg: toUtf8(JSON.stringify(msg)), funds }),
  };
  const res = await send(client, address, [m], memo);
  if (res.code !== 0) throw new Error(`tx ${res.transactionHash} failed: ${res.rawLog}`);
  return res;
}

async function create() {
  const info = await api<{ contract: string; chain_id: string }>("GET", "/api/info");
  const seed = JSON.parse(readFileSync(path.resolve(ROOT_DIR, opt("spec", "demo/seed-campaign.json")!), "utf8"));
  const until = opt("hours") ? Date.now() + Number(opt("hours")) * 3600_000 : Date.parse(`${opt("until", "2027-01-20")}T00:00:00Z`);
  const duration = Math.floor((until - Date.now()) / 1000);
  if (!(duration > 3600)) throw new Error(`--until must be in the future`);
  const { address } = await signingClient(keyName);

  const draft = await api<{ draft_id: string; requester_token: string; contract: string; msg: any; funds: { denom: string; amount: string }[]; max_tasks: number }>(
    "POST",
    "/api/drafts",
    { ...seed, requester: address, terms_text: TERMS, duration_seconds: duration },
  );
  const c = draft.msg.create_campaign.campaign;
  console.log(`coordinator ${url} · contract ${info.contract}`);
  console.log(`"${c.title}": ${seed.items.length} items + ${seed.gold.length} gold, ${draft.max_tasks} tasks, funds ${formatMec(draft.funds[0].amount)}`);
  console.log(`deadline ${new Date(c.timing.deadline * 1000).toISOString()} · spec ${c.spec_uri}`);
  if (/localhost|127\.0\.0\.1/.test(c.spec_uri) && !has("allow-local"))
    throw new Error("the coordinator's PUBLIC_URL is local, and it is written on chain. Set PUBLIC_URL on the server (or pass --allow-local for a local test).");
  if (has("dry-run")) return console.log("dry run: nothing sent");

  const res = await execute(draft.contract, draft.msg, draft.funds, `HumanLoop: ${label}`);
  console.log(`create tx ${res.transactionHash} · ${txLink(res.transactionHash)}`);
  let reg: { cid: number } | null = null;
  for (let i = 0; i < 20 && !reg; i++) {
    try {
      reg = await api<{ cid: number }>("POST", `/api/drafts/${draft.draft_id}/register`, { tx_hash: res.transactionHash });
    } catch (e) {
      if (i === 19) throw e;
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
  const cid = reg!.cid;
  mkdirSync(SECRETS, { recursive: true });
  const host = new URL(url).host.replace(/[^a-z0-9.-]/gi, "_");
  writeFileSync(path.join(SECRETS, `requester-${host}-${cid}.json`), JSON.stringify({ url, cid, requester: address, requester_token: draft.requester_token }, null, 2));
  record(`${label}: create and fund (hosted coordinator)`, res, { cid, url, tasks: draft.max_tasks });
  console.log(`campaign ${cid} registered: ${url}/#/c/${cid}`);
  console.log(`To manage it in a browser as the requester, this key's wallet and token are needed; close it with: npm run seed -- close ${cid} --url ${url}`);
}

async function close() {
  const cid = Number(args[0]);
  if (!Number.isSafeInteger(cid)) throw new Error("usage: seed close <cid> --url <coordinator>");
  const host = new URL(url).host.replace(/[^a-z0-9.-]/gi, "_");
  const file = path.join(SECRETS, `requester-${host}-${cid}.json`);
  if (!existsSync(file)) throw new Error(`no requester token at ${file}`);
  const { requester_token } = JSON.parse(readFileSync(file, "utf8"));
  const info = await api<{ contract: string }>("GET", "/api/info");
  const msg = await api<unknown>("GET", `/api/campaigns/${cid}/close-msg`, undefined, { "x-hl-requester": requester_token });
  const res = await execute(info.contract, msg, [], "HumanLoop: close and certify");
  record(`${label}: close and certify (gold revealed)`, res, { cid, url });
  console.log(`closed: ${res.transactionHash} · certificate ${url}/#/cert/${cid}`);
}

async function challenge() {
  const [cid, round, index] = args.slice(0, 3).map(Number);
  const rows = (args[3] ?? "").split(",").filter(Boolean).map(Number);
  const reason = args[4] ?? "";
  if (![cid, round, index].every(Number.isSafeInteger) || !rows.length || !reason)
    throw new Error('usage: seed challenge <cid> <round> <index> <row,row> "<reason>" --url <coordinator>');
  const info = await api<{ contract: string }>("GET", "/api/info");
  const q = await queryClient();
  const c = await q.queryContractSmart(info.contract, { campaign: { cid } });
  const { rounds } = await q.queryContractSmart(info.contract, { rounds: { cid } });
  const b = rounds.find((r: { round: number }) => r.round === round)?.batches?.[index];
  if (!b) throw new Error(`no batch ${index} in round ${round}`);
  // The contract requires at least challenge_bond_bps of the batch value, rounded up.
  const bond = (BigInt(b.value) * BigInt(c.challenge_bond_bps) + 9_999n) / 10_000n;
  const res = await execute(info.contract, { challenge_batch: { cid, round, index, rows, reason } }, [{ denom: c.denom, amount: bond.toString() }], "HumanLoop: challenge");
  record(`${label}: requester challenges round ${round} batch ${index} (rows ${rows.join(",")}, bond ${bond} ${c.denom})`, res, { cid, round, index, rows, reason, bond: bond.toString() });
  console.log(`challenged: ${res.transactionHash} · ${txLink(res.transactionHash)}`);
}

if (!url) throw new Error("pass --url <coordinator base url>");
if (cmd === "create") await create();
else if (cmd === "close") await close();
else if (cmd === "challenge") await challenge();
else console.log("usage: npm run seed -- create|close … (see the header of scripts/src/seed.ts)");
