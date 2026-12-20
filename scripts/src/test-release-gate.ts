// Exercises humanloop-release-gate live on chain (testnet or mainnet):
// 1. Registers a strict release policy (e.g. min 3 humans, min 40 labels)
// 2. Proves CheckEligibility + EvaluateRelease REJECTS an under-verified campaign on chain
// 3. Registers & proves EvaluateRelease APPROVES a qualifying campaign on chain
import { createHash } from "node:crypto";
import { MsgExecuteContract } from "cosmjs-types/cosmwasm/wasm/v1/tx";
import { toUtf8 } from "@cosmjs/encoding";
import { CHAIN_ID, NETWORK } from "./config.js";
import { contractAddress, record, send, signingClient } from "./chain.js";

const gate = contractAddress("release_gate");
const { client, address } = await signingClient(NETWORK === "mainnet" ? "requester" : "deployer");

const mode = process.argv[2] ?? "testnet-demo";
const candidateHash = createHash("sha256").update(`humanloop-model-${CHAIN_ID}-${mode}`).digest("hex");

function execMsg(msg: unknown) {
  return [
    {
      typeUrl: "/cosmwasm.wasm.v1.MsgExecuteContract",
      value: MsgExecuteContract.fromPartial({
        sender: address,
        contract: gate,
        msg: toUtf8(JSON.stringify(msg)),
        funds: [],
      }),
    },
  ];
}

if (mode === "testnet-demo") {
  const strictId = `prod-gate-strict-${Math.floor(Date.now() / 1000)}`;
  const reg1 = await send(
    client,
    address,
    execMsg({
      register_release: {
        release_id: strictId,
        model_name: "ME Support Assistant v2 (Production Policy)",
        candidate_hash: candidateHash,
        policy: {
          min_unique_humans: 3,
          min_labels: 40,
          min_kyc_level: 2,
          max_rejection_rate_bps: 2000,
          max_single_human_share_bps: 5000,
          require_gold_revealed: true,
          require_not_force_closed: true,
          expected_dataset_root: null,
        },
      },
    }),
  );
  if (reg1.code !== 0) throw new Error(`register strict failed: ${reg1.rawLog}`);
  record("release-gate: register strict production policy", reg1, { release_id: strictId });
  console.log(`registered ${strictId} · tx ${reg1.transactionHash}`);

  // Preflight check on campaign 7 (2 humans, 8 labels) -> ineligible
  const elig7 = await client.queryContractSmart(gate, {
    check_eligibility: { release_id: strictId, cid: 7 },
  });
  console.log("preflight strict vs cid 7:", JSON.stringify(elig7));

  // Force-broadcast EvaluateRelease against campaign 7 -> MUST FAIL ON CHAIN!
  const rej = await send(
    client,
    address,
    execMsg({ evaluate_release: { release_id: strictId, cid: 7 } }),
    "expected policy refusal on under-verified campaign 7",
    350_000,
  );
  console.log(`evaluate strict vs cid 7: code=${rej.code} tx=${rej.transactionHash}`);
  if (rej.code === 0) throw new Error("expected on-chain policy rejection for campaign 7!");
  record("release-gate: refuse under-verified campaign 7 on chain", rej, {
    release_id: strictId,
    cid: 7,
    expected_refusal: true,
    failures: elig7.failures,
  });

  // Register a dev/staging policy matching campaign 7 (2 humans, 8 labels, gold revealed) -> APPROVES!
  const stagingId = `staging-gate-c7-${Math.floor(Date.now() / 1000)}`;
  const reg2 = await send(
    client,
    address,
    execMsg({
      register_release: {
        release_id: stagingId,
        model_name: "ME Support Assistant v2 (Staging Check)",
        candidate_hash: candidateHash,
        policy: {
          min_unique_humans: 2,
          min_labels: 8,
          min_kyc_level: 2,
          max_rejection_rate_bps: 2000,
          max_single_human_share_bps: 7500,
          require_gold_revealed: true,
          require_not_force_closed: true,
          expected_dataset_root: null,
        },
      },
    }),
  );
  if (reg2.code !== 0) throw new Error(`register staging failed: ${reg2.rawLog}`);
  record("release-gate: register staging policy", reg2, { release_id: stagingId });

  const appr = await send(
    client,
    address,
    execMsg({ evaluate_release: { release_id: stagingId, cid: 7 } }),
  );
  if (appr.code !== 0) throw new Error(`approve staging failed: ${appr.rawLog}`);
  record("release-gate: approve campaign 7 via cross-contract Certificate query", appr, {
    release_id: stagingId,
    cid: 7,
  });
  console.log(`approved ${stagingId} against cid 7 · tx ${appr.transactionHash}`);
}
