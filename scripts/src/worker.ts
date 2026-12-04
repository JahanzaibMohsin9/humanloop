// Scripted TEST worker: drives a coordinator exactly like the web app's worker
// page (enroll, signed answers, batch checks, receipts), for multi-worker test
// runs on testnet. Its answers are chosen by this script, not by a person, so
// runs made with it are labelled as scripted in the run records.
//
//   npm run worker -- <key> <cid> --url <coordinator> [--tasks 5] [--pick random|first|<response id>]
//                     [--answers <file.json>] [--delay 3500] [--enroll-only]
//
// <key> is a key name from scripts/.env (see `npm run keygen`) whose address has a
// testnet ME ID. Enrollment is relayed by the operator key (`deployer`), so the
// worker needs no MEC. The per-campaign session key is saved in scripts/.secrets/.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { makeSignDoc } from "@cosmjs/amino";
import { toBase64 as cosmToBase64, toUtf8 } from "@cosmjs/encoding";
import { MsgExecuteContract } from "cosmjs-types/cosmwasm/wasm/v1/tx";
import {
  Ctx,
  answerDigest,
  answerHash,
  apiDigest,
  batchRoots,
  fromBase64,
  fromHex,
  newSessionKey,
  receiptHash,
  rowLeaf,
  sessionKeyFrom,
  signDigest,
  taskId,
  toBase64,
  toHex,
  verifyDigest,
} from "@humanloop/proofs";
import { SCRIPTS_DIR } from "./config.js";
import { contractAddress, eventAttr, queryClient, record, send, signingClient, walletFor } from "./chain.js";

const [keyName, cidArg, ...args] = process.argv.slice(2);
const opt = (name: string, fallback?: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const url = (opt("url") ?? "").replace(/\/$/, "");
const cid = Number(cidArg);
if (!keyName || !Number.isSafeInteger(cid) || !url) {
  console.log("usage: npm run worker -- <key> <cid> --url <coordinator> [--tasks 5] [--pick random|first|<response id>] [--answers file] [--enroll-only]");
  process.exit(1);
}
const maxTasks = Number(opt("tasks", "5"));
const pick = opt("pick", "random")!;
const delayMs = Number(opt("delay", "3500"));
const answerKey: Record<string, string> = opt("answers") ? JSON.parse(readFileSync(opt("answers")!, "utf8")) : {};
const SECRETS = path.join(SCRIPTS_DIR, ".secrets");
const host = new URL(url).host.replace(/[^a-z0-9.-]/gi, "_");
const sessionFile = path.join(SECRETS, `session-${host}-${cid}-${keyName}.json`);
const contract = contractAddress("humanloop");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function http<T>(method: string, p: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  for (let i = 0; ; i++) {
    const res = await fetch(`${url}${p}`, {
      method,
      headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    if (res.ok) return JSON.parse(text) as T;
    if (res.status >= 500 && i < 4) {
      await sleep(3000);
      continue;
    }
    throw new Error(`${method} ${p}: ${res.status} ${text}`);
  }
}

/** Enrolls through the operator relay (EnrollFor): the worker signs the contract's payload (ADR-36). */
async function enroll(sessionPub: Uint8Array) {
  const worker = await walletFor(keyName);
  const q = await queryClient();
  const c = await q.queryContractSmart(contract, { campaign: { cid } });
  const nonce = toHex(crypto.getRandomValues(new Uint8Array(8)));
  const expiry = Math.floor(Date.now() / 1000) + 600;
  const { payload } = await q.queryContractSmart(contract, {
    enroll_payload: { cid, session_pubkey: toBase64(sessionPub), terms_hash: c.terms_hash, nonce, expiry },
  });
  const doc = makeSignDoc(
    [{ type: "sign/MsgSignData", value: { signer: worker.address, data: cosmToBase64(toUtf8(payload)) } }],
    { gas: "0", amount: [] },
    "",
    "",
    0,
    0,
  );
  const { signature } = await worker.amino.signAmino(worker.address, doc);
  const msg = {
    enroll_for: { cid, worker_pubkey: signature.pub_key.value, session_pubkey: toBase64(sessionPub), terms_hash: c.terms_hash, nonce, expiry, signature: signature.signature },
  };
  const { client, address } = await signingClient("deployer");
  const res = await send(client, address, [
    { typeUrl: "/cosmwasm.wasm.v1.MsgExecuteContract", value: MsgExecuteContract.fromPartial({ sender: address, contract, msg: toUtf8(JSON.stringify(msg)), funds: [] }) },
  ]);
  if (res.code !== 0) throw new Error(`enroll failed: ${res.rawLog}`);
  const eid = Number(eventAttr(res, "wasm", "enrollment_id") ?? 0);
  const rec = record(`scripted test worker ${keyName} enrolls in campaign ${cid} (relayed)`, res, { contract, cid, worker: worker.address, did: eventAttr(res, "wasm", "did") });
  console.log(`✓ enrolled ${worker.address} (ME DID ${eventAttr(res, "wasm", "did")}) · ${rec.link}`);
  return { eid, address: worker.address };
}

async function main() {
  const info = await http<{ chain_id: string; contract: string }>("GET", "/api/info");
  if (info.contract !== contract) throw new Error(`coordinator uses ${info.contract}, scripts use ${contract}`);
  const ctx: Ctx = { chainId: info.chain_id, contract };
  const { address } = await walletFor(keyName);

  // Seat: reuse the saved session key, or enroll with a new one.
  let saved = existsSync(sessionFile) ? JSON.parse(readFileSync(sessionFile, "utf8")) : null;
  const can = await http<{ ok: boolean; code: string; reason: string; enrollment_id: number | null }>("GET", `/api/campaigns/${cid}/can-enroll?address=${address}`);
  if (!saved) {
    if (!can.ok) throw new Error(`${keyName} (${address}) can't enroll: ${can.code}: ${can.reason}`);
    const key = newSessionKey();
    mkdirSync(SECRETS, { recursive: true });
    // Saved before the tx, so a lost response never strands the seat.
    writeFileSync(sessionFile, JSON.stringify({ address, session_key: toHex(key.privateKey) }, null, 2));
    const { eid } = await enroll(key.publicKey);
    saved = { address, session_key: toHex(key.privateKey), eid };
    writeFileSync(sessionFile, JSON.stringify(saved, null, 2));
  } else if (!saved.eid) {
    if (can.code !== "already_enrolled" || !can.enrollment_id) throw new Error(`session file exists but no seat on chain (${can.code}); delete ${sessionFile} to retry`);
    saved.eid = can.enrollment_id;
    writeFileSync(sessionFile, JSON.stringify(saved, null, 2));
  }
  if (args.includes("--enroll-only")) return;

  const key = sessionKeyFrom(fromHex(saved.session_key));
  const eid: number = saved.eid;
  const auth = (method: string, p: string) => {
    const ts = Math.floor(Date.now() / 1000);
    const sig = signDigest(key.privateKey, apiDigest(ctx, { method, path: p, cid, enrollmentId: eid, ts }));
    return { "x-hl-auth": `${cid}.${eid}.${ts}.${toBase64(sig)}` };
  };
  const work = <T>(method: "GET" | "POST", sub: string, body?: unknown) => {
    const p = `/api/campaigns/${cid}/work/${sub}`;
    return http<T>(method, p, body, auth(method, p));
  };
  const signed = new Map<string, unknown>();

  const confirm = async (seq: number) => {
    const b = await work<{ batch_root: string; submitted_count: number; rows: { task_id: string; answer: unknown; nonce: string; sig: string }[] }>("GET", `batches/${seq}`);
    const leaves = b.rows.map((r) => {
      const ah = answerHash(r.answer);
      if (!verifyDigest(key.publicKey, answerDigest(ctx, { cid, enrollmentId: eid, taskId: fromHex(r.task_id), answerHash: ah, nonce: r.nonce }), fromBase64(r.sig)))
        throw new Error(`batch ${seq} has a row this key did not sign`);
      if (signed.has(r.task_id) && JSON.stringify(signed.get(r.task_id)) !== JSON.stringify(r.answer)) throw new Error(`batch ${seq} changed an answer`);
      return { taskId: fromHex(r.task_id), leaf: rowLeaf({ cid, taskId: fromHex(r.task_id), answerHash: ah, sessionPubkey: key.publicKey, sig: fromBase64(r.sig) }), accepted: true, gold: false };
    });
    const roots = batchRoots(leaves);
    if (toHex(roots.batchRoot) !== b.batch_root || roots.submittedCount !== b.submitted_count) throw new Error(`batch ${seq} root mismatch`);
    const sig = signDigest(key.privateKey, receiptHash(ctx, { cid, enrollmentId: eid, batchSeq: seq, batchRoot: roots.batchRoot, submittedCount: roots.submittedCount }));
    await work("POST", `batches/${seq}/receipt`, { sig: toBase64(sig) });
    console.log(`✓ batch ${seq} checked and receipted (${b.submitted_count} rows)`);
  };

  let answered = 0;
  for (let guard = 0; guard < 200; guard++) {
    const n = await work<any>("GET", "next");
    if (n.kind === "receipt_needed") {
      await confirm(n.batch_seq);
      continue;
    }
    if (n.kind !== "task") {
      console.log(`coordinator: ${n.kind}`);
      break;
    }
    if (answered >= maxTasks) {
      // Wrap up what's answered so it can be paid.
      const s = await work<{ unbatched: number }>("GET", "me");
      if (s.unbatched > 0) {
        const r = await work<{ batch_seq: number | null }>("POST", "finish", {});
        if (r.batch_seq) await confirm(r.batch_seq);
      }
      break;
    }
    if (toHex(taskId(n.item)) !== n.task_id) throw new Error("task id does not match its item");
    const ids: string[] = n.display_order;
    const chosen =
      answerKey[n.item.prompt] ?? (pick === "random" ? ids[Math.floor(Math.random() * ids.length)] : pick === "first" ? ids[0] : ids.includes(pick) ? pick : ids[0]);
    const answer = { chosen_id: chosen, displayed_order: ids };
    const nonce = toHex(crypto.getRandomValues(new Uint8Array(12)));
    const sig = toBase64(signDigest(key.privateKey, answerDigest(ctx, { cid, enrollmentId: eid, taskId: fromHex(n.task_id), answerHash: answerHash(answer), nonce })));
    await sleep(delayMs); // stays above the coordinator's minimum time per task
    const r = await work<{ batch_seq: number | null }>("POST", "answer", { task_id: n.task_id, answer, nonce, sig });
    signed.set(n.task_id, answer);
    answered++;
    console.log(`answered ${answered}: "${n.item.prompt.slice(0, 60)}" → ${chosen}`);
    if (r.batch_seq) await confirm(r.batch_seq);
  }
  const me = await work<any>("GET", "me");
  console.log(`seat ${eid}: ${me.answered} answered · batches ${me.batches.map((b: any) => `${b.batch_seq}:${b.status}(${b.accepted}/${b.submitted})`).join(" ") || "none"}`);
}

try {
  await main();
} catch (e) {
  console.error(`✗ ${(e as Error).message}`);
  // exitCode instead of process.exit: avoids a libuv assert on Windows.
  process.exitCode = 1;
}
