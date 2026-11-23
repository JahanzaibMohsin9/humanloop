// Spike 1: upload + instantiate the did-probe contract on mechain_400-1.
//   npm run deploy:probe [-- <min_level>]   (default 2)
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import pako from "pako";
import { MsgInstantiateContract, MsgStoreCode } from "cosmjs-types/cosmwasm/wasm/v1/tx";
import { toUtf8 } from "@cosmjs/encoding";
import { ROOT_DIR, formatMec } from "./config.js";
import { eventAttr, record, saveDeployment, send, signingClient } from "./chain.js";

const minLevel = Number(process.argv[2] ?? 2);
const wasmPath = path.join(ROOT_DIR, "artifacts", "did_probe.wasm");
if (!existsSync(wasmPath)) throw new Error("artifacts/did_probe.wasm missing: run scripts/build-wasm.sh");
const wasm = readFileSync(wasmPath);
const checksum = createHash("sha256").update(wasm).digest("hex");

const { client, address } = await signingClient("deployer");
const bal = await client.getBalance(address, "umec");
console.log(`deployer ${address} · ${formatMec(bal.amount)}`);
if (BigInt(bal.amount) === 0n) throw new Error("deployer has no MEC: claim at https://www.mec.me/en-US/faucet");

console.log(`uploading did_probe.wasm (${wasm.length} bytes, sha256 ${checksum})…`);
const store = await send(client, address, [
  {
    typeUrl: "/cosmwasm.wasm.v1.MsgStoreCode",
    value: MsgStoreCode.fromPartial({ sender: address, wasmByteCode: pako.gzip(wasm) }),
  },
]);
if (store.code !== 0) throw new Error(`store failed: ${store.rawLog}`);
const codeId = Number(eventAttr(store, "store_code", "code_id"));
console.log(`code_id ${codeId} · tx ${store.transactionHash} · gas ${store.gasUsed}`);
record("probe: store code", store, { code_id: codeId, checksum });

const init = await send(client, address, [
  {
    typeUrl: "/cosmwasm.wasm.v1.MsgInstantiateContract",
    value: MsgInstantiateContract.fromPartial({
      sender: address,
      admin: address,
      codeId: BigInt(codeId),
      label: `humanloop did-probe v0.1 (min_level ${minLevel})`,
      msg: toUtf8(JSON.stringify({ min_level: minLevel })),
      funds: [],
    }),
  },
]);
if (init.code !== 0) throw new Error(`instantiate failed: ${init.rawLog}`);
const contract = eventAttr(init, "instantiate", "_contract_address")!;
console.log(`contract ${contract} · tx ${init.transactionHash}`);
record("probe: instantiate", init, { code_id: codeId, contract });

saveDeployment("did_probe", {
  code_id: codeId,
  address: contract,
  checksum,
  min_level: minLevel,
  store_tx: store.transactionHash,
  instantiate_tx: init.transactionHash,
  deployed_at: new Date().toISOString(),
});
console.log("saved deployments/testnet.json and demo/run_records.json");
