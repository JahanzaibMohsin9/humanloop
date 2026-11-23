// Spike 1 checks against the deployed did-probe contract.
//   npm run probe -- did <me1...> [me1...]       contract DID query vs LCD
//   npm run probe -- adr36 <keyname>              sign with ADR-36, verify in-contract
//   npm run probe -- register <keyname> [--force] claim a seat (--force records a rejection tx)
import { makeSignDoc } from "@cosmjs/amino";
import { toBase64, toUtf8 } from "@cosmjs/encoding";
import { MsgExecuteContract } from "cosmjs-types/cosmwasm/wasm/v1/tx";
import { LCD } from "./config.js";
import { contractAddress, queryClient, record, send, signingClient, walletFor } from "./chain.js";

const [cmd, ...args] = process.argv.slice(2);
const contract = contractAddress("did_probe");

async function did(addresses: string[]) {
  const q = await queryClient();
  for (const address of addresses) {
    const viaContract = await q.queryContractSmart(contract, { did: { address } });
    const lcd = await (await fetch(`${LCD}/metaearth/did/did?address=${address}`)).json();
    const check2 = await q.queryContractSmart(contract, { check_human: { address, min_level: 2 } });
    console.log(`\n${address}`);
    console.log("  contract  :", JSON.stringify(viaContract.record));
    console.log("  lcd       :", JSON.stringify(lcd.info ?? lcd));
    console.log("  human ≥ 2 :", check2.ok ? "✓" : `✗ ${check2.error}`);
  }
}

async function adr36(name: string) {
  const w = await walletFor(name);
  const data = toUtf8(`HumanLoop spike 1 · ${new Date().toISOString()}`);
  const doc = makeSignDoc(
    [{ type: "sign/MsgSignData", value: { signer: w.address, data: toBase64(data) } }],
    { gas: "0", amount: [] },
    "",
    "",
    0,
    0,
  );
  const { signature } = await w.amino.signAmino(w.address, doc);
  const q = await queryClient();
  const msg = {
    verify_adr36: {
      signer: w.address,
      pubkey: signature.pub_key.value,
      data: toBase64(data),
      signature: signature.signature,
    },
  };
  const good = await q.queryContractSmart(contract, msg);
  const tampered = await q.queryContractSmart(contract, {
    verify_adr36: { ...msg.verify_adr36, data: toBase64(toUtf8("tampered")) },
  });
  console.log("valid signature   :", good.ok ? "✓ accepted" : `✗ ${good.error}`);
  console.log("tampered payload  :", tampered.ok ? "✗ ACCEPTED (bug!)" : `✓ rejected (${tampered.error})`);
  if (!good.ok || tampered.ok) process.exit(1);
}

async function register(name: string, force: boolean) {
  const { client, address } = await signingClient(name);
  const msg = {
    typeUrl: "/cosmwasm.wasm.v1.MsgExecuteContract",
    value: MsgExecuteContract.fromPartial({
      sender: address,
      contract,
      msg: toUtf8(JSON.stringify({ register: {} })),
      funds: [],
    }),
  };
  try {
    const res = await send(client, address, [msg], "", force ? 400_000 : undefined);
    const rec = record(`probe: register (${name})`, res, { contract, sender: address });
    console.log(res.code === 0 ? "✓ registered" : `✗ rejected on chain: ${res.rawLog}`);
    console.log(rec.link);
  } catch (e) {
    console.log(`✗ rejected in simulation: ${(e as Error).message}`);
    console.log("  (re-run with --force to put the rejection on chain as a run record)");
  }
}

switch (cmd) {
  case "did":
    await did(args);
    break;
  case "adr36":
    await adr36(args[0] ?? "deployer");
    break;
  case "register":
    await register(args[0] ?? "deployer", args.includes("--force"));
    break;
  default:
    console.log("usage: npm run probe -- did <addr...> | adr36 <key> | register <key> [--force]");
}
