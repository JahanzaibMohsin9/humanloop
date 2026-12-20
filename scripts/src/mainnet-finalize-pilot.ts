// Closes Mainnet Campaign #1 (gold reveal + refund + immutable Mainnet Certificate #1)
// and proves BOTH cross-contract Release Gate outcomes on ME Mainnet (code 16):
//   1. Strict production policy (min 3 KYC-2 humans, 40 labels) -> REFUSED ON CHAIN (code 5)
//   2. Pilot staging policy (min 1 KYC-2 human, 20 labels, gold revealed) -> APPROVED ON CHAIN (code 0)
import { readFileSync } from "node:fs";
import path from "node:path";
import { MsgExecuteContract } from "cosmjs-types/cosmwasm/wasm/v1/tx";
import { toUtf8 } from "@cosmjs/encoding";
import { NETWORK, ROOT_DIR } from "./config.js";
import { contractAddress, record, send, signingClient } from "./chain.js";

if (NETWORK !== "mainnet") throw new Error("Run with ME_NETWORK=mainnet");

const hl = contractAddress("humanloop");
const gate = contractAddress("release_gate");
const cid = 1;

const { client: reqClient, address: requester } = await signingClient("requester");
const sec = JSON.parse(
  readFileSync(path.join(ROOT_DIR, "scripts", ".secrets", `mainnet-campaign-${cid}.json`), "utf8"),
);

function exec(contract: string, msg: unknown) {
  return [
    {
      typeUrl: "/cosmwasm.wasm.v1.MsgExecuteContract",
      value: MsgExecuteContract.fromPartial({
        sender: requester,
        contract,
        msg: toUtf8(JSON.stringify(msg)),
        funds: [],
      }),
    },
  ];
}

// 1. Close Mainnet Campaign #1 (reveals committed gold set, refunds unused MEC, mints Certificate #1)
const closeRes = await send(
  reqClient,
  requester,
  exec(hl, {
    close_campaign: {
      cid,
      gold_salt: sec.gold_salt,
      gold_file_hash: sec.gold_file_hash,
      gold_uri: "https://humanloop-me.vercel.app/#/mainnet",
      stats_hash: null,
    },
  }),
  "HumanLoop Mainnet CloseCampaign #1 (gold reveal + immutable Certificate #1)",
);
if (closeRes.code !== 0) throw new Error(`close_campaign failed: ${closeRes.rawLog}`);
console.log(`Closed Mainnet Campaign #1 ✓ tx ${closeRes.transactionHash}`);
record("mainnet: close_campaign #1 (gold revealed, unused MEC refunded, Certificate #1 written)", closeRes, {
  cid,
  gold_file_hash: sec.gold_file_hash,
});

const cert = await reqClient.queryContractSmart(hl, { certificate: { cid } });
console.log("Mainnet Certificate #1:", JSON.stringify(cert, null, 2));

// 2. Strict production policy (3 KYC-2 humans, 40 labels) -> MUST REFUSE Campaign #1 ON MAINNET!
const strictId = "me-assistant-mainnet-v1";
const preStrict = await reqClient.queryContractSmart(gate, {
  check_eligibility: { release_id: strictId, cid },
});
console.log("Mainnet strict preflight:", JSON.stringify(preStrict));

const refuseGate = await send(
  reqClient,
  requester,
  exec(gate, { evaluate_release: { release_id: strictId, cid } }),
  "expected mainnet refusal: 1 human / 20 labels below strict 3-human / 40-label prod policy",
  350_000,
);
console.log(`Mainnet strict EvaluateRelease: code=${refuseGate.code} tx=${refuseGate.transactionHash}`);
if (refuseGate.code === 0) throw new Error("Expected strict production policy to refuse 1-human campaign!");
record("mainnet: release-gate refuse under-powered campaign #1 against 3-human prod policy", refuseGate, {
  release_id: strictId,
  cid,
  expected_refusal: true,
  failures: preStrict.failures,
});

// 3. Staging policy (1 KYC-2 human, 20 labels, gold revealed, 0% rejection) -> APPROVES ON MAINNET!
const stagingId = "me-assistant-mainnet-pilot-v1";
const regStaging = await send(
  reqClient,
  requester,
  exec(gate, {
    register_release: {
      release_id: stagingId,
      model_name: "HumanLoop Verified AI Assistant v1 (Mainnet Pilot Gate)",
      candidate_hash: sec.blind_declaration_sha256,
      policy: {
        min_unique_humans: 1,
        min_labels: 20,
        min_kyc_level: 2,
        max_rejection_rate_bps: 2000,
        max_single_human_share_bps: 10000,
        require_gold_revealed: true,
        require_not_force_closed: true,
        expected_dataset_root: cert.dataset_root,
      },
    },
  }),
  "Register Mainnet Pilot Release Policy bound to exact Certificate #1 dataset_root",
);
if (regStaging.code !== 0) throw new Error(`register staging failed: ${regStaging.rawLog}`);
record("mainnet: release-gate register pilot policy bound to exact dataset_root", regStaging, {
  release_id: stagingId,
  expected_dataset_root: cert.dataset_root,
});

const approveGate = await send(
  reqClient,
  requester,
  exec(gate, { evaluate_release: { release_id: stagingId, cid } }),
  "Mainnet Cross-Contract Release Gate Approval against Certificate #1",
);
if (approveGate.code !== 0) throw new Error(`approve pilot failed: ${approveGate.rawLog}`);
console.log(`Mainnet Release Gate APPROVED "${stagingId}" ✓ tx ${approveGate.transactionHash}`);
record("mainnet: release-gate approved model via cross-contract Certificate #1 query", approveGate, {
  release_id: stagingId,
  cid,
  dataset_root: cert.dataset_root,
});
