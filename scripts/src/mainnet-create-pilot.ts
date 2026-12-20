// Creates Mainnet Campaign #1 from demo/mainnet-pilot/campaign-spec.json,
// commits the blinded model mapping & hidden gold set, executes a live
// on-chain no-ME-ID refusal proof from `unverified`, and registers the
// production release policy on `humanloop-release-gate`.
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { MsgExecuteContract } from "cosmjs-types/cosmwasm/wasm/v1/tx";
import { toUtf8 } from "@cosmjs/encoding";
import { goldCommitment, merkleRoot, taskId, toHex } from "@humanloop/proofs";
import { CHAIN_ID, NETWORK, ROOT_DIR } from "./config.js";
import { contractAddress, eventAttr, record, send, signingClient, walletFor } from "./chain.js";

if (NETWORK !== "mainnet") {
  throw new Error("Run with ME_NETWORK=mainnet");
}

const specPath = path.join(ROOT_DIR, "demo", "mainnet-pilot", "campaign-spec.json");
const spec = JSON.parse(readFileSync(specPath, "utf8"));

const hlContract = contractAddress("humanloop");
const gateContract = contractAddress("release_gate");
const arbiterAddr = (await walletFor("arbiter")).address;

// Compute deterministic item_root over all 20 items + 3 gold items
const allItems = [
  ...spec.items.map((it: any) => ({ prompt: it.prompt, responses: it.responses })),
  ...spec.gold.map((g: any) => ({ prompt: g.prompt, responses: g.responses })),
];
const taskIds = allItems.map((it) => taskId(it));
const itemRoot = toHex(merkleRoot(taskIds)!);
const termsHash = createHash("sha256").update(spec.terms_text, "utf8").digest("hex");

// Secret gold file & commitment (saved privately in scripts/.secrets/)
const goldSalt = randomBytes(32);
const goldPayload = JSON.stringify(
  spec.gold.map((g: any) => ({
    task_id: toHex(taskId({ prompt: g.prompt, responses: g.responses })),
    expected_id: g.expected_id,
  })),
);
const goldFileHash = createHash("sha256").update(goldPayload, "utf8").digest();
const goldCommitHex = toHex(goldCommitment(goldSalt, goldFileHash));

// Blinded model mapping commitment (pre-committed before any votes!)
const blindSalt = randomBytes(32).toString("hex");
const blindDeclaration = {
  format: "humanloop/evaluation/v1",
  campaign_title: spec.title,
  salt: blindSalt,
  date: new Date().toISOString().slice(0, 10),
  criteria: "Accuracy, security correctness, calibration, and practical clarity",
  rule: { min_unique_humans: 3, min_labels: 40, min_win_percent: 55 },
  systems: [
    { id: "alpha", label: "Candidate Assistant A (Verified-Engineering Prompting)" },
    { id: "beta", label: "Baseline Assistant B (Unconstrained Fast Reply)" },
  ],
};
const blindHash = createHash("sha256")
  .update(JSON.stringify(blindDeclaration), "utf8")
  .digest("hex");

const maxTasks = spec.items.length * spec.answers_per_item + spec.gold.length * spec.answers_per_item; // 69
const rewardPerTask = BigInt(spec.reward_per_task_umec);
const baseEscrow = rewardPerTask * BigInt(maxTasks);
const feeEscrow = (baseEscrow * 500n) / 10_000n;
const totalFunded = baseEscrow + feeEscrow;

const nowSec = Math.floor(Date.now() / 1000);
const deadline = nowSec + 20 * 3600; // 20 hours from now (covers full pre-deadline window)
const proposalGrace = 3600;
const settlementWindow = Number(spec.settlement_window); // 180s
const resolveTimeout = Number(spec.resolve_timeout); // 300s
const grace = proposalGrace + settlementWindow + resolveTimeout + 600;

const { client: reqClient, address: requester } = await signingClient("requester");
console.log(`[${CHAIN_ID}] requester ${requester} funding Campaign #1 (${totalFunded} umec, max_tasks=${maxTasks})`);

const createMsg = {
  create_campaign: {
    campaign: {
      task_type: "preference",
      title: spec.title,
      item_root: itemRoot,
      spec_uri: `https://humanloop-me.vercel.app/#/mainnet`,
      terms_hash: termsHash,
      terms_uri: `https://humanloop-me.vercel.app/#/mainnet`,
      license_id: spec.license_id,
      assignee: spec.assignee,
      reward_per_task: rewardPerTask.toString(),
      max_tasks: maxTasks,
      max_tasks_per_worker: spec.max_tasks_per_worker,
      min_kyc_level: spec.min_kyc_level,
      timing: {
        deadline,
        proposal_grace: proposalGrace,
        settlement_window: settlementWindow,
        resolve_timeout: resolveTimeout,
        grace,
      },
      challenge_bond_bps: spec.challenge_bond_bps,
      gold_commitment: goldCommitHex,
      arbiter: arbiterAddr,
    },
  },
};

const createRes = await send(
  reqClient,
  requester,
  [
    {
      typeUrl: "/cosmwasm.wasm.v1.MsgExecuteContract",
      value: MsgExecuteContract.fromPartial({
        sender: requester,
        contract: hlContract,
        msg: toUtf8(JSON.stringify(createMsg)),
        funds: [{ denom: "umec", amount: totalFunded.toString() }],
      }),
    },
  ],
  "HumanLoop Mainnet Campaign #1 (3-human blinded AI benchmark)",
);
if (createRes.code !== 0) throw new Error(`create_campaign failed: ${createRes.rawLog}`);
const cid = Number(eventAttr(createRes, "wasm", "cid") ?? 1);
console.log(`Created Mainnet Campaign #${cid} ✓ tx ${createRes.transactionHash}`);
record("mainnet: create_campaign #1 (blinded AI benchmark, 4 separated roles)", createRes, {
  cid,
  requester,
  arbiter: arbiterAddr,
  max_tasks: maxTasks,
  funded_umec: totalFunded.toString(),
  item_root: itemRoot,
  terms_hash: termsHash,
  gold_commitment: goldCommitHex,
  blind_declaration_sha256: blindHash,
});

// Save private reveal secrets in gitignored scripts/.secrets/
const secretsDir = path.join(ROOT_DIR, "scripts", ".secrets");
mkdirSync(secretsDir, { recursive: true });
writeFileSync(
  path.join(secretsDir, `mainnet-campaign-${cid}.json`),
  JSON.stringify(
    {
      cid,
      contract: hlContract,
      item_root: itemRoot,
      terms_hash: termsHash,
      gold_salt: toHex(goldSalt),
      gold_file_hash: toHex(goldFileHash),
      gold_commitment: goldCommitHex,
      gold_payload: goldPayload,
      blind_declaration: blindDeclaration,
      blind_declaration_sha256: blindHash,
    },
    null,
    2,
  ),
);

// 2. Live Mainnet refusal proof: unverified wallet (no ME ID) tries Enroll -> MUST FAIL ON CHAIN!
const { client: unvClient, address: unverified } = await signingClient("unverified");
const dummySession = Buffer.from(
  "0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798",
  "hex",
).toString("base64");
const canUnv = await unvClient.queryContractSmart(hlContract, {
  can_enroll: { cid, address: unverified },
});
console.log("Mainnet can_enroll (unverified):", JSON.stringify(canUnv));

const refuseRes = await send(
  unvClient,
  unverified,
  [
    {
      typeUrl: "/cosmwasm.wasm.v1.MsgExecuteContract",
      value: MsgExecuteContract.fromPartial({
        sender: unverified,
        contract: hlContract,
        msg: toUtf8(
          JSON.stringify({
            enroll: { cid, session_pubkey: dummySession, terms_hash: termsHash },
          }),
        ),
        funds: [],
      }),
    },
  ],
  "expected mainnet refusal: wallet has no ME ID",
  300_000,
);
console.log(`Mainnet unverified Enroll: code=${refuseRes.code} tx=${refuseRes.transactionHash}`);
if (refuseRes.code === 0) throw new Error("SECURITY FAILURE: unverified wallet was allowed to enroll!");
record("mainnet: refuse Enroll from wallet without ME ID (on chain)", refuseRes, {
  cid,
  sender: unverified,
  expected_refusal: true,
  can_enroll_code: canUnv.code,
});

// 3. Register production model release candidate on Mainnet humanloop-release-gate
const releaseId = "me-assistant-mainnet-v1";
const regGate = await send(
  reqClient,
  requester,
  [
    {
      typeUrl: "/cosmwasm.wasm.v1.MsgExecuteContract",
      value: MsgExecuteContract.fromPartial({
        sender: requester,
        contract: gateContract,
        msg: toUtf8(
          JSON.stringify({
            register_release: {
              release_id: releaseId,
              model_name: "HumanLoop Verified AI Assistant v1 (Mainnet Policy)",
              candidate_hash: blindHash,
              policy: {
                min_unique_humans: 3,
                min_labels: 40,
                min_kyc_level: 2,
                max_rejection_rate_bps: 2000,
                max_single_human_share_bps: 4000,
                require_gold_revealed: true,
                require_not_force_closed: true,
                expected_dataset_root: null,
              },
            },
          }),
        ),
        funds: [],
      }),
    },
  ],
  "Register Mainnet Model Release Policy (3 KYC-2 humans, 40+ labels)",
);
if (regGate.code !== 0) throw new Error(`register_release failed: ${regGate.rawLog}`);
console.log(`Registered Mainnet release policy "${releaseId}" ✓ tx ${regGate.transactionHash}`);
record("mainnet: release-gate register production policy (3 KYC-2 humans, 40+ labels)", regGate, {
  release_id: releaseId,
  candidate_hash: blindHash,
});
