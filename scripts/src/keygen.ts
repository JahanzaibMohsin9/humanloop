// Creates a fresh TESTNET key and stores its mnemonic in scripts/.env (gitignored).
//   npm run keygen -- deployer
//   npm run keygen -- demo_level1      (keep at Real-Person; never upgrade)
//   npm run keygen -- demo_unverified  (never apply for an ME ID)
//   npm run keygen -- demo_requester
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { DirectSecp256k1HdWallet } from "@cosmjs/proto-signing";
import { ENV_FILE, PREFIX } from "./config.js";

const name = (process.argv[2] ?? "deployer").toLowerCase();
if (!/^[a-z][a-z0-9_]*$/.test(name)) throw new Error("key name: letters, digits, underscore");
const key = `${name.toUpperCase()}_MNEMONIC`;

const existing = existsSync(ENV_FILE) ? readFileSync(ENV_FILE, "utf8") : "";
const match = existing.match(new RegExp(`^${key}=(.+)$`, "m"));

let wallet: DirectSecp256k1HdWallet;
if (match?.[1].trim()) {
  wallet = await DirectSecp256k1HdWallet.fromMnemonic(match[1].trim(), { prefix: PREFIX });
  console.log(`${key} already exists.`);
} else {
  wallet = await DirectSecp256k1HdWallet.generate(24, { prefix: PREFIX });
  const line = `${existing && !existing.endsWith("\n") ? "\n" : ""}${key}=${wallet.mnemonic}\n`;
  appendFileSync(ENV_FILE, line);
  console.log(`Created ${key} in scripts/.env (testnet only; back it up in the team password manager).`);
}
const [{ address }] = await wallet.getAccounts();
console.log(`\n${name}: ${address}\n`);
console.log("Next: https://www.mec.me/en-US/faucet → claim 2 MEC for this address");
if (name !== "demo_unverified") {
  const option = name === "demo_level1" ? "Real-Person Verification" : "Advanced Verification";
  console.log(`      and Testnet ME ID → ${option}`);
}
