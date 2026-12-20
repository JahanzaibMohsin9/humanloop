// Upload + instantiate the immutable humanloop-release-gate contract on testnet or mainnet.
// Queries humanloop::Certificate on-chain via WasmQuery::Smart to gate AI model promotion.
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import pako from "pako";
import { MsgInstantiateContract, MsgStoreCode } from "cosmjs-types/cosmwasm/wasm/v1/tx";
import { toUtf8 } from "@cosmjs/encoding";
import {
  CHAIN_ID,
  DEPLOYMENTS_FILE,
  NETWORK,
  RECORDS_FILE,
  ROOT_DIR,
  formatMec,
} from "./config.js";
import {
  contractAddress,
  eventAttr,
  record,
  saveDeployment,
  send,
  signingClient,
} from "./chain.js";

const wasmPath = path.join(ROOT_DIR, "artifacts", "humanloop_release_gate.wasm");
if (!existsSync(wasmPath)) {
  throw new Error("artifacts/humanloop_release_gate.wasm missing: run scripts/build-wasm-docker.sh");
}
const wasm = readFileSync(wasmPath);
const checksum = createHash("sha256").update(wasm).digest("hex");
const humanloopContract = contractAddress("humanloop");

const { client, address } = await signingClient("deployer");
const bal = await client.getBalance(address, "umec");
console.log(`[${NETWORK} / ${CHAIN_ID}] deployer ${address} · ${formatMec(bal.amount)}`);
console.log(`target humanloop contract: ${humanloopContract}`);

const existingCodeArg = process.argv.indexOf("--code-id");
let codeId: number;
let storeTxHash = process.argv.indexOf("--store-tx") >= 0 ? process.argv[process.argv.indexOf("--store-tx") + 1] : "";
if (existingCodeArg >= 0) {
  codeId = Number(process.argv[existingCodeArg + 1]);
  console.log(`using existing code_id ${codeId}`);
} else {
  const store = await send(client, address, [
    {
      typeUrl: "/cosmwasm.wasm.v1.MsgStoreCode",
      value: MsgStoreCode.fromPartial({ sender: address, wasmByteCode: pako.gzip(wasm) }),
    },
  ]);
  if (store.code !== 0) throw new Error(`store failed: ${store.rawLog}`);
  codeId = Number(eventAttr(store, "store_code", "code_id"));
  storeTxHash = store.transactionHash;
  console.log(`code_id ${codeId} · tx ${store.transactionHash} · gas ${store.gasUsed}`);
  record("release-gate: store code", store, { code_id: codeId, checksum, network: CHAIN_ID });
}

const version = process.argv[2] ?? "v1.0";
const instantiateMsg = { humanloop_contract: humanloopContract };
const init = await send(client, address, [
  {
    typeUrl: "/cosmwasm.wasm.v1.MsgInstantiateContract",
    value: MsgInstantiateContract.fromPartial({
      sender: address,
      admin: "", // immutable: no migrations, ever
      codeId: BigInt(codeId),
      label: `humanloop-release-gate ${version}`,
      msg: toUtf8(JSON.stringify(instantiateMsg)),
      funds: [],
    }),
  },
]);
if (init.code !== 0) throw new Error(`instantiate failed: ${init.rawLog}`);
const contract = eventAttr(init, "instantiate", "_contract_address")!;
console.log(`contract ${contract} · tx ${init.transactionHash}`);
record("release-gate: instantiate (no admin)", init, {
  code_id: codeId,
  contract,
  humanloop_contract: humanloopContract,
});

const info = await client.getContract(contract);
console.log(`wasm admin: ${info.admin ? info.admin : "none ✓"}`);

saveDeployment("release_gate", {
  version,
  network: CHAIN_ID,
  code_id: codeId,
  address: contract,
  checksum,
  admin: info.admin ?? null,
  humanloop_contract: humanloopContract,
  store_tx: storeTxHash,
  instantiate_tx: init.transactionHash,
  deployed_at: new Date().toISOString(),
});
console.log(`saved ${DEPLOYMENTS_FILE} and ${RECORDS_FILE}`);
