// Executes a live cross-contract WasmQuery refusal on ME Mainnet release_gate (code 16):
// Attempts EvaluateRelease on open Campaign #1 -> refused on chain (CertificateNotFound).
import { MsgExecuteContract } from "cosmjs-types/cosmwasm/wasm/v1/tx";
import { toUtf8 } from "@cosmjs/encoding";
import { NETWORK } from "./config.js";
import { contractAddress, record, send, signingClient } from "./chain.js";

if (NETWORK !== "mainnet") throw new Error("Run with ME_NETWORK=mainnet");
const gate = contractAddress("release_gate");
const { client, address } = await signingClient("requester");

const pre = await client.queryContractSmart(gate, {
  check_eligibility: { release_id: "me-assistant-mainnet-v1", cid: 1 },
});
console.log("Mainnet ReleaseGate preflight:", JSON.stringify(pre));

const res = await send(
  client,
  address,
  [
    {
      typeUrl: "/cosmwasm.wasm.v1.MsgExecuteContract",
      value: MsgExecuteContract.fromPartial({
        sender: address,
        contract: gate,
        msg: toUtf8(JSON.stringify({ evaluate_release: { release_id: "me-assistant-mainnet-v1", cid: 1 } })),
        funds: [],
      }),
    },
  ],
  "expected mainnet refusal: campaign #1 still open, no certificate yet",
  350_000,
);
console.log("Mainnet ReleaseGate EvaluateRelease:", res.code, res.transactionHash);
if (res.code === 0) throw new Error("Expected refusal on open campaign #1!");
record("mainnet: release-gate refuse open campaign #1 via cross-contract WasmQuery", res, {
  release_id: "me-assistant-mainnet-v1",
  cid: 1,
  expected_refusal: true,
  failures: pre.failures,
});
