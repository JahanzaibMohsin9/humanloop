// Upload + instantiate the humanloop contract on testnet or mainnet (ME_NETWORK=mainnet).
// Deployed with NO wasm admin: the code can never be changed or migrated.
//   ME_NETWORK=mainnet npm run deploy:humanloop -- v1.0
//
// Uses distinct role keys (deployer=config_owner, operator, arbiter, fee_collector)
// when present in the active env file, enforcing true role separation on chain.
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import pako from "pako";
import { MsgInstantiateContract, MsgStoreCode } from "cosmjs-types/cosmwasm/wasm/v1/tx";
import { toUtf8 } from "@cosmjs/encoding";
import {
  CHAIN_ID,
  DENOM,
  DEPLOYMENTS_FILE,
  NETWORK,
  RECORDS_FILE,
  ROOT_DIR,
  formatMec,
} from "./config.js";
import {
  eventAttr,
  loadDeployments,
  record,
  saveDeployment,
  send,
  signingClient,
  walletFor,
} from "./chain.js";

const FEE_BPS = 500; // 5% platform fee on top of rewards
const MAX_ESCROW = DENOM === "uusdt" ? "1000000000" : "10000000000"; // 1000 USDT or 100 MEC

const wasmPath = path.join(ROOT_DIR, "artifacts", "humanloop.wasm");
if (!existsSync(wasmPath)) {
  throw new Error("artifacts/humanloop.wasm missing: run scripts/build-wasm-docker.sh");
}
const wasm = readFileSync(wasmPath);
const checksum = createHash("sha256").update(wasm).digest("hex");

const { client, address } = await signingClient("deployer");
const bal = await client.getBalance(address, "umec");
console.log(`[${NETWORK} / ${CHAIN_ID}] deployer ${address} · ${formatMec(bal.amount)}`);

async function roleAddr(name: string, fallback: string): Promise<string> {
  const key = `${name.toUpperCase()}_MNEMONIC`;
  if (!process.env[key]) return fallback;
  return (await walletFor(name)).address;
}

const operatorAddr = await roleAddr("operator", address);
const arbiterAddr = await roleAddr("arbiter", address);
const feeCollectorAddr = await roleAddr("fee_collector", address);
const distinctRoles = new Set([address, operatorAddr, arbiterAddr, feeCollectorAddr]).size;
console.log(
  `roles (${distinctRoles} distinct): owner=${address} operator=${operatorAddr} arbiter=${arbiterAddr} fee=${feeCollectorAddr}`,
);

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
record("humanloop: store code", store, { code_id: codeId, checksum, network: CHAIN_ID });

const instantiateMsg = {
  config_owner: address,
  default_operator: operatorAddr,
  fee_collector: feeCollectorAddr,
  fee_bps: FEE_BPS,
  max_escrow_per_campaign: MAX_ESCROW,
  arbiters: [arbiterAddr],
  denom: DENOM,
};
const version = process.argv[2] ?? (NETWORK === "mainnet" ? "v1.0" : "dev");
const init = await send(client, address, [
  {
    typeUrl: "/cosmwasm.wasm.v1.MsgInstantiateContract",
    value: MsgInstantiateContract.fromPartial({
      sender: address,
      admin: "", // immutable: no migrations, ever
      codeId: BigInt(codeId),
      label: `humanloop ${version} (${DENOM})`,
      msg: toUtf8(JSON.stringify(instantiateMsg)),
      funds: [],
    }),
  },
]);
if (init.code !== 0) throw new Error(`instantiate failed: ${init.rawLog}`);
const contract = eventAttr(init, "instantiate", "_contract_address")!;
console.log(`contract ${contract} · tx ${init.transactionHash}`);
record("humanloop: instantiate (no admin)", init, {
  code_id: codeId,
  contract,
  denom: DENOM,
  distinct_roles: distinctRoles,
});

const info = await client.getContract(contract);
console.log(`wasm admin: ${info.admin ? info.admin : "none ✓"}`);

const depKey = DENOM === "umec" ? "humanloop" : `humanloop_${DENOM}`;
const prev = loadDeployments()[depKey];
if (prev) saveDeployment(`${depKey}_${(prev.version as string | undefined) ?? "previous"}`, prev);
saveDeployment(depKey, {
  version,
  network: CHAIN_ID,
  denom: DENOM,
  code_id: codeId,
  address: contract,
  checksum,
  admin: info.admin ?? null,
  distinct_roles: distinctRoles,
  config: instantiateMsg,
  store_tx: store.transactionHash,
  instantiate_tx: init.transactionHash,
  deployed_at: new Date().toISOString(),
});
console.log(`saved ${DEPLOYMENTS_FILE} and ${RECORDS_FILE}`);
