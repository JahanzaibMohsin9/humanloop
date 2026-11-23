// Upload + instantiate the humanloop contract on mechain_400-1.
// Deployed with NO wasm admin: the code can never be changed or migrated.
//   npm run deploy:humanloop -- <version label, e.g. v0.2>
//
// Until dedicated keys exist, the deployer is also config owner, operator,
// arbiter and fee collector. UpdateConfig changes these for future campaigns.
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import pako from "pako";
import { MsgInstantiateContract, MsgStoreCode } from "cosmjs-types/cosmwasm/wasm/v1/tx";
import { toUtf8 } from "@cosmjs/encoding";
import { ROOT_DIR, formatMec } from "./config.js";
import { eventAttr, loadDeployments, record, saveDeployment, send, signingClient } from "./chain.js";

const FEE_BPS = 500; // 5% platform fee on top of rewards
const MAX_ESCROW = "10000000000"; // 100 MEC per campaign (testnet cap)

const wasmPath = path.join(ROOT_DIR, "artifacts", "humanloop.wasm");
if (!existsSync(wasmPath)) throw new Error("artifacts/humanloop.wasm missing: run scripts/build-wasm.sh");
const wasm = readFileSync(wasmPath);
const checksum = createHash("sha256").update(wasm).digest("hex");

const { client, address } = await signingClient("deployer");
const bal = await client.getBalance(address, "umec");
console.log(`deployer ${address} · ${formatMec(bal.amount)}`);

console.log(`uploading humanloop.wasm (${wasm.length} bytes, sha256 ${checksum})…`);
const store = await send(client, address, [
  {
    typeUrl: "/cosmwasm.wasm.v1.MsgStoreCode",
    value: MsgStoreCode.fromPartial({ sender: address, wasmByteCode: pako.gzip(wasm) }),
  },
]);
if (store.code !== 0) throw new Error(`store failed: ${store.rawLog}`);
const codeId = Number(eventAttr(store, "store_code", "code_id"));
console.log(`code_id ${codeId} · tx ${store.transactionHash} · gas ${store.gasUsed}`);
record("humanloop: store code", store, { code_id: codeId, checksum });

const instantiateMsg = {
  config_owner: address,
  default_operator: address,
  fee_collector: address,
  fee_bps: FEE_BPS,
  max_escrow_per_campaign: MAX_ESCROW,
  arbiters: [address],
};
const init = await send(client, address, [
  {
    typeUrl: "/cosmwasm.wasm.v1.MsgInstantiateContract",
    value: MsgInstantiateContract.fromPartial({
      sender: address,
      admin: "", // immutable: no migrations, ever
      codeId: BigInt(codeId),
      label: `humanloop ${process.argv[2] ?? "dev"}`,
      msg: toUtf8(JSON.stringify(instantiateMsg)),
      funds: [],
    }),
  },
]);
if (init.code !== 0) throw new Error(`instantiate failed: ${init.rawLog}`);
const contract = eventAttr(init, "instantiate", "_contract_address")!;
console.log(`contract ${contract} · tx ${init.transactionHash}`);
record("humanloop: instantiate (no admin)", init, { code_id: codeId, contract });

const info = await client.getContract(contract);
console.log(`wasm admin: ${info.admin ? info.admin : "none ✓"}`);

// Keep the previous deployment: its campaigns stay live on chain.
const prev = loadDeployments().humanloop;
if (prev) saveDeployment(`humanloop_${(prev.version as string | undefined) ?? "previous"}`, prev);
saveDeployment("humanloop", {
  version: process.argv[2] ?? "dev",
  code_id: codeId,
  address: contract,
  checksum,
  admin: info.admin ?? null,
  config: instantiateMsg,
  store_tx: store.transactionHash,
  instantiate_tx: init.transactionHash,
  deployed_at: new Date().toISOString(),
});
console.log("saved deployments/testnet.json and demo/run_records.json");
