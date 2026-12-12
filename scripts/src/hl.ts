// Smoke-test CLI for the deployed humanloop contract.
//   npm run hl -- create [--tasks 20] [--reward 1000]   fund a small campaign (umec)
//   npm run hl -- enroll <worker-key> <cid> [--force]   worker signs (ADR-36), operator relays
//   npm run hl -- show <cid>                            campaign summary
//   npm run hl -- cancel <cid>                          refund (only with zero enrollments)
//   npm run hl -- force-close <cid> [--key deployer]    close after deadline + grace (anyone)
//   npm run hl -- disputes <cid>                        list challenged batches
//   npm run hl -- resolve <cid> <round> <index> upheld|dismissed [--key deployer]   arbiter ruling
//   npm run hl -- arbiters <me1...> [<me1...>]         update allowlisted arbiters (config_owner)
//
// Campaign secrets (gold salt) are kept in scripts/.secrets/, which is gitignored.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { makeSignDoc } from "@cosmjs/amino";
import { Random, Secp256k1 } from "@cosmjs/crypto";
import { toBase64, toHex, toUtf8 } from "@cosmjs/encoding";
import { MsgExecuteContract } from "cosmjs-types/cosmwasm/wasm/v1/tx";
import type { Coin } from "@cosmjs/stargate";
import { DENOM, SCRIPTS_DIR, formatMec } from "./config.js";
import { contractAddress, eventAttr, queryClient, record, send, signingClient, walletFor } from "./chain.js";

const [cmd, ...args] = process.argv.slice(2);
const contract = contractAddress("humanloop");
const sha256 = (data: Uint8Array | string) => createHash("sha256").update(data).digest();
const flag = (name: string, fallback: number) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? Number(args[i + 1]) : fallback;
};

const SMOKE_TERMS =
  "HumanLoop smoke-test campaign terms v0. Enrollment and payouts are permanently public on-chain; " +
  "each row is attributable to your ME DID and wallet. Testnet only.";

async function execute(sender: string, msg: object, funds: Coin[] = [], forceGas?: number) {
  const { client, address } = await signingClient(sender);
  const tx = {
    typeUrl: "/cosmwasm.wasm.v1.MsgExecuteContract",
    value: MsgExecuteContract.fromPartial({
      sender: address,
      contract,
      msg: toUtf8(JSON.stringify(msg)),
      funds,
    }),
  };
  return send(client, address, [tx], "", forceGas);
}

async function create() {
  const tasks = flag("tasks", 20);
  const reward = BigInt(flag("reward", 1000));
  const q = await queryClient();
  const cfg = await q.queryContractSmart(contract, { config: {} });
  const base = reward * BigInt(tasks);
  const total = base + (base * BigInt(cfg.fee_bps)) / 10_000n;

  const now = Math.floor(Date.now() / 1000);
  const day = 86_400;
  const salt = randomBytes(16);
  const goldFileHash = sha256("smoke gold file: no gold rows");
  const campaign = {
    task_type: "preference",
    title: "Smoke test: which answer is more helpful?",
    item_root: toHex(sha256("smoke items v0")),
    spec_uri: "https://github.com/JahanzaibMohsin9/humanloop",
    terms_hash: toHex(sha256(SMOKE_TERMS)),
    terms_uri: "inline:smoke-terms-v0",
    license_id: "CC-BY-4.0",
    assignee: "HumanLoop testnet",
    reward_per_task: reward.toString(),
    max_tasks: tasks,
    max_tasks_per_worker: tasks,
    min_kyc_level: 2,
    timing: {
      deadline: now + 7 * day,
      proposal_grace: day,
      settlement_window: 3_600,
      resolve_timeout: day,
      grace: 3 * day,
    },
    challenge_bond_bps: 1_000,
    gold_commitment: toHex(sha256(Buffer.concat([salt, goldFileHash]))),
  };

  const res = await execute("deployer", { create_campaign: { campaign } }, [
    { denom: DENOM, amount: total.toString() },
  ]);
  if (res.code !== 0) throw new Error(res.rawLog);
  const cid = eventAttr(res, "wasm", "cid")!;
  const rec = record(`humanloop: create campaign ${cid}`, res, { contract, cid, funded: total.toString() });
  const dir = path.join(SCRIPTS_DIR, ".secrets");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    path.join(dir, `campaign-${cid}.json`),
    JSON.stringify({ cid, gold_salt: toHex(salt), gold_file_hash: toHex(goldFileHash), terms: SMOKE_TERMS }, null, 2),
  );
  console.log(`✓ campaign ${cid} funded with ${formatMec(total)} (${tasks} tasks × ${reward} umec + fee)`);
  console.log(rec.link);
}

async function enroll(workerKey: string, cid: number, force: boolean) {
  const worker = await walletFor(workerKey);
  const q = await queryClient();
  const c = await q.queryContractSmart(contract, { campaign: { cid } });

  // A fresh per-campaign session key; the browser keeps it in IndexedDB.
  const session = await Secp256k1.makeKeypair(Random.getBytes(32));
  const sessionPubkey = Secp256k1.compressPubkey(session.pubkey);
  const nonce = toHex(Random.getBytes(8));
  const expiry = Math.floor(Date.now() / 1000) + 600;

  // Ask the contract for the exact text, then sign it like a wallet would.
  const { payload } = await q.queryContractSmart(contract, {
    enroll_payload: { cid, session_pubkey: toBase64(sessionPubkey), terms_hash: c.terms_hash, nonce, expiry },
  });
  const doc = makeSignDoc(
    [{ type: "sign/MsgSignData", value: { signer: worker.address, data: toBase64(toUtf8(payload)) } }],
    { gas: "0", amount: [] },
    "",
    "",
    0,
    0,
  );
  const { signature } = await worker.amino.signAmino(worker.address, doc);
  console.log(`worker ${worker.address} signed:\n  ${payload}`);

  const msg = {
    enroll_for: {
      cid,
      worker_pubkey: signature.pub_key.value,
      session_pubkey: toBase64(sessionPubkey),
      terms_hash: c.terms_hash,
      nonce,
      expiry,
      signature: signature.signature,
    },
  };
  try {
    const res = await execute("deployer", msg, [], force ? 600_000 : undefined);
    const rec = record(`humanloop: enroll ${workerKey} in campaign ${cid}`, res, { contract, cid, worker: worker.address });
    console.log(res.code === 0 ? `✓ enrolled (DID ${eventAttr(res, "wasm", "did")})` : `✗ rejected on chain: ${res.rawLog}`);
    console.log(rec.link);
  } catch (e) {
    console.log(`✗ rejected in simulation: ${(e as Error).message}`);
    console.log("  (re-run with --force to put the rejection on chain as a run record)");
  }
}

async function show(cid: number) {
  const q = await queryClient();
  const c = await q.queryContractSmart(contract, { campaign: { cid } });
  console.log(`campaign ${c.id} · ${c.status} · "${c.title}"`);
  console.log(`  requester ${c.requester} · min ME ID level ${c.min_kyc_level}`);
  console.log(`  reward ${c.reward_per_task} umec × ${c.max_tasks} · enrollments ${c.n_enrollments} · rounds ${c.n_rounds}`);
  console.log(`  ledger ${JSON.stringify(c.ledger)}`);
  console.log(`  stats  ${JSON.stringify(c.stats)}`);
}

async function cancel(cid: number) {
  const res = await execute("deployer", { cancel_campaign: { cid } });
  if (res.code !== 0) throw new Error(res.rawLog);
  console.log(`✓ cancelled; ${record(`humanloop: cancel campaign ${cid}`, res, { contract, cid }).link}`);
}

async function forceClose(cid: number, key: string) {
  if (!Number.isSafeInteger(cid) || cid < 1) throw new Error("usage: npm run hl -- force-close <cid> [--key deployer]");
  const res = await execute(key, { force_close: { cid } });
  if (res.code !== 0) throw new Error(res.rawLog);
  const rec = record(`humanloop: force-close campaign ${cid}`, res, { contract, cid });
  console.log(`✓ force-closed; ${rec.link}`);
}

async function disputes(cid: number) {
  const q = await queryClient();
  const { rounds } = (await q.queryContractSmart(contract, { rounds: { cid, limit: 100 } })) as { rounds: any[] };
  let n = 0;
  for (const r of rounds)
    (r.batches as any[]).forEach((b, i) => {
      if (!b.challenge) return;
      n++;
      console.log(`round ${r.round} index ${i} · ${b.status} · enrollment ${b.enrollment_id} · rows ${JSON.stringify(b.challenge.rows)} · "${b.challenge.reason}"${b.challenge.outcome ? ` · ${b.challenge.outcome}` : ""}`);
    });
  if (!n) console.log("no challenged batches");
}

async function resolve(cid: number, round: number, index: number, ruling: string, key: string) {
  if (ruling !== "upheld" && ruling !== "dismissed") throw new Error("ruling must be upheld or dismissed");
  const res = await execute(key, { resolve: { cid, round, index, upheld: ruling === "upheld" } });
  if (res.code !== 0) throw new Error(res.rawLog);
  const rec = record(`humanloop: arbiter rules on challenged batch (${ruling})`, res, { contract, cid, round, index, upheld: ruling === "upheld" });
  console.log(`✓ ${ruling}; ${rec.link}`);
}

async function setArbiters(arbiters: string[]) {
  if (!arbiters.length) throw new Error("usage: npm run hl -- arbiters <me1...> [<me1...>]");
  const res = await execute("deployer", { update_config: { arbiters } });
  if (res.code !== 0) throw new Error(res.rawLog);
  const rec = record("humanloop: update arbiter allowlist", res, { contract, arbiters });
  console.log(`✓ arbiters updated (${arbiters.join(", ")}); ${rec.link}`);
}

switch (cmd) {
  case "create":
    await create();
    break;
  case "enroll":
    await enroll(args[0] ?? "deployer", Number(args[1] ?? 1), args.includes("--force"));
    break;
  case "show":
    await show(Number(args[0] ?? 1));
    break;
  case "cancel":
    await cancel(Number(args[0]));
    break;
  case "force-close": {
    const k = args.indexOf("--key");
    await forceClose(Number(args[0]), k >= 0 ? args[k + 1] : "deployer");
    break;
  }
  case "disputes":
    await disputes(Number(args[0]));
    break;
  case "resolve": {
    const k = args.indexOf("--key");
    await resolve(Number(args[0]), Number(args[1]), Number(args[2]), args[3], k >= 0 ? args[k + 1] : "deployer");
    break;
  }
  case "arbiters":
    await setArbiters(args);
    break;
  default:
    console.log("usage: npm run hl -- create | enroll <key> <cid> [--force] | show <cid> | cancel <cid> | force-close <cid> | disputes <cid> | resolve <cid> <round> <index> upheld|dismissed | arbiters <me1...>");
}
