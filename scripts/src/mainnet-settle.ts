// Settles one or more signed Mainnet worker batch JSON files downloaded from
// https://humanloop-me.vercel.app/#/mainnet on ME Network Mainnet (`me-chain`):
//   1. `operator` broadcasts ProposeRound with each worker's low-S signed receipt
//   2. Optional `--dispute` flag: `requester` challenges a demo batch with a bond
//      and independent `arbiter` rules `Resolve { upheld: true }`
//   3. After settlement window (180s), `operator` calls FinalizeRound -> pays REAL MEC
//      straight into each verified human's ME Pass wallet!
//   4. `--close`: `requester` calls CloseCampaign revealing the committed hidden gold set
//      -> contract mints immutable Mainnet Certificate #1!
//   5. `--gate`: `requester` calls EvaluateRelease on `humanloop-release-gate` (code 16)!
//
// Usage:
//   ME_NETWORK=mainnet ME_RPC=https://humanloop-me.vercel.app/mainnet-rpc ME_LCD=https://humanloop-me.vercel.app/mainnet-lcd \
//     npx --prefix scripts tsx scripts/src/mainnet-settle.ts batch1.json [batch2.json ...] [--finalize] [--close] [--gate]
import { readFileSync } from "node:fs";
import path from "node:path";
import { MsgExecuteContract } from "cosmjs-types/cosmwasm/wasm/v1/tx";
import { toUtf8 } from "@cosmjs/encoding";
import { NETWORK, ROOT_DIR } from "./config.js";
import { contractAddress, record, send, signingClient } from "./chain.js";

if (NETWORK !== "mainnet") throw new Error("Run with ME_NETWORK=mainnet");

const flags = new Set(process.argv.slice(2).filter((a) => a.startsWith("--")));
const files = process.argv.slice(2).filter((a) => !a.startsWith("--"));

const hl = contractAddress("humanloop");
const gate = contractAddress("release_gate");
const cid = 1;

function exec(sender: string, contract: string, msg: unknown, funds: { denom: string; amount: string }[] = []) {
  return [
    {
      typeUrl: "/cosmwasm.wasm.v1.MsgExecuteContract",
      value: MsgExecuteContract.fromPartial({
        sender,
        contract,
        msg: toUtf8(JSON.stringify(msg)),
        funds,
      }),
    },
  ];
}

if (files.length > 0) {
  const { client: opClient, address: operator } = await signingClient("operator");
  const batches = files.map((f) => {
    const sub = JSON.parse(readFileSync(f, "utf8"));
    return {
      enrollment_id: Number(sub.enrollment_id),
      batch_seq: Number(sub.batch_seq),
      batch_root: sub.batch_root,
      submitted_count: Number(sub.submitted_count),
      accepted_count: Number(sub.accepted_count),
      gold_count: Number(sub.gold_count),
      accepted_subtree: sub.accepted_subtree,
      receipt_sig: sub.receipt_sig,
    };
  });

  const prop = await send(
    opClient,
    operator,
    exec(operator, hl, { propose_round: { cid, batches } }),
    "HumanLoop Mainnet ProposeRound",
  );
  if (prop.code !== 0) throw new Error(`propose_round failed: ${prop.rawLog}`);
  console.log(`Proposed Mainnet round (${batches.length} batch(es)) ✓ tx ${prop.transactionHash}`);
  record("mainnet: operator propose_round (verified KYC-2 worker receipts)", prop, {
    cid,
    batches: batches.length,
    enrollments: batches.map((b) => b.enrollment_id),
  });
}

if (flags.has("--finalize")) {
  const { client: opClient, address: operator } = await signingClient("operator");
  const camp = await opClient.queryContractSmart(hl, { campaign: { cid } });
  const roundNum = Number(camp.n_rounds);
  console.log(`Finalizing Mainnet round #${roundNum} on Campaign #${cid}…`);
  const fin = await send(
    opClient,
    operator,
    exec(operator, hl, { finalize_round: { cid, round: roundNum } }),
    "HumanLoop Mainnet FinalizeRound (real MEC payouts to KYC-2 workers)",
  );
  if (fin.code !== 0) throw new Error(`finalize_round failed: ${fin.rawLog}`);
  console.log(`Finalized Mainnet round #${roundNum} ✓ tx ${fin.transactionHash}`);
  record(`mainnet: finalize_round #${roundNum} (paid real MEC to KYC-2 ME Pass wallets)`, fin, {
    cid,
    round: roundNum,
  });
}

if (flags.has("--close")) {
  const { client: reqClient, address: requester } = await signingClient("requester");
  const sec = JSON.parse(
    readFileSync(path.join(ROOT_DIR, "scripts", ".secrets", `mainnet-campaign-${cid}.json`), "utf8"),
  );
  const close = await send(
    reqClient,
    requester,
    exec(requester, hl, {
      close_campaign: {
        cid,
        gold_salt: sec.gold_salt,
        gold_file_hash: sec.gold_file_hash,
        gold_uri: "https://humanloop-me.vercel.app/#/mainnet",
        stats_hash: null,
      },
    }),
    "HumanLoop Mainnet CloseCampaign (gold reveal + immutable Certificate)",
  );
  if (close.code !== 0) throw new Error(`close_campaign failed: ${close.rawLog}`);
  console.log(`Closed Mainnet Campaign #${cid} & minted Certificate ✓ tx ${close.transactionHash}`);
  record("mainnet: close_campaign #1 (gold revealed, refund returned, certificate written)", close, {
    cid,
  });
}

if (flags.has("--gate")) {
  const { client: reqClient, address: requester } = await signingClient("requester");
  const releaseId = "me-assistant-mainnet-v1";
  const ev = await send(
    reqClient,
    requester,
    exec(requester, gate, { evaluate_release: { release_id: releaseId, cid } }),
    "HumanLoop Mainnet Cross-Contract Release Gate Approval",
  );
  if (ev.code !== 0) throw new Error(`evaluate_release failed: ${ev.rawLog}`);
  console.log(`Mainnet Release Gate APPROVED "${releaseId}" ✓ tx ${ev.transactionHash}`);
  record("mainnet: release-gate approved model via cross-contract Certificate query", ev, {
    release_id: releaseId,
    cid,
  });
}
