import { config as loadEnv } from "dotenv";
import { fileURLToPath } from "node:url";
import path from "node:path";

export const SCRIPTS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const ROOT_DIR = path.resolve(SCRIPTS_DIR, "..");

export type NetworkKey = "testnet" | "mainnet";
export const NETWORK: NetworkKey =
  process.env.ME_NETWORK?.toLowerCase() === "mainnet" ? "mainnet" : "testnet";

export const ENV_FILE = path.join(
  SCRIPTS_DIR,
  NETWORK === "mainnet" ? ".env.mainnet" : ".env",
);

loadEnv({ path: ENV_FILE });

const DEFAULTS = {
  testnet: {
    chainId: "mechain_400-1",
    rpc: "https://beta-hub-26657.explorer-testnet.me",
    lcd: "https://beta-hub-1317.explorer-testnet.me",
    explorerTx: "https://www.explorer-testnet.me/en-US/transactions/{hash}",
    lcdTx: "https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/{hash}",
    deploymentsFile: "testnet.json",
    recordsFile: "run_records.json",
  },
  mainnet: {
    chainId: "me-chain",
    rpc: "http://118.175.0.247:16657",
    lcd: "http://118.175.0.247:11317",
    explorerTx: "https://explorer.mec.me/en-US/transactions/{hash}",
    lcdTx: "http://118.175.0.247:11317/cosmos/tx/v1beta1/txs/{hash}",
    deploymentsFile: "mainnet.json",
    recordsFile: "mainnet_run_records.json",
  },
} as const;

const NET = DEFAULTS[NETWORK];

export const CHAIN_ID = process.env.ME_CHAIN_ID ?? NET.chainId;
export const PREFIX = "me";
export const DENOM = process.env.ME_DENOM ?? "umec";
export const DECIMALS = DENOM === "uusdt" ? 6 : 8;
export const RPC = process.env.ME_RPC ?? NET.rpc;
export const LCD = process.env.ME_LCD ?? NET.lcd;
export const EXPLORER_TX = process.env.ME_EXPLORER_TX ?? NET.explorerTx;
export const TX_LINK = NETWORK === "mainnet" ? EXPLORER_TX : NET.lcdTx;
export const DEPLOYMENTS_FILE = path.join(ROOT_DIR, "deployments", NET.deploymentsFile);
export const RECORDS_FILE = path.join(ROOT_DIR, "demo", NET.recordsFile);

/** CheckTx floor: every tx must pay at least this much, whatever its gas. */
export const MIN_FEE_UMEC = 10_000;
/** Chain minimum gas price (umec per gas). */
export const GAS_PRICE_UMEC = 0.02;
export const GAS_MULTIPLIER = 1.4;

export const txLink = (hash: string) => TX_LINK.replace("{hash}", hash);

export function formatMec(umec: string | bigint): string {
  const v = BigInt(umec);
  const whole = v / 10n ** BigInt(DECIMALS);
  const frac = (v % 10n ** BigInt(DECIMALS))
    .toString()
    .padStart(DECIMALS, "0")
    .replace(/0+$/, "");
  const sym = DENOM === "uusdt" ? "USDT" : "MEC";
  return frac ? `${whole}.${frac} ${sym}` : `${whole} ${sym}`;
}
