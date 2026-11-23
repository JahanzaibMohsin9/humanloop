import { config as loadEnv } from "dotenv";
import { fileURLToPath } from "node:url";
import path from "node:path";

export const SCRIPTS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const ROOT_DIR = path.resolve(SCRIPTS_DIR, "..");
export const ENV_FILE = path.join(SCRIPTS_DIR, ".env");

loadEnv({ path: ENV_FILE });

export const CHAIN_ID = "mechain_400-1";
export const PREFIX = "me";
export const DENOM = "umec";
export const DECIMALS = 8;
export const RPC = process.env.ME_RPC ?? "https://beta-hub-26657.explorer-testnet.me";
export const LCD = process.env.ME_LCD ?? "https://beta-hub-1317.explorer-testnet.me";
export const TX_LINK =
  process.env.ME_EXPLORER_TX ?? `${LCD}/cosmos/tx/v1beta1/txs/{hash}`;

/** CheckTx floor: every tx must pay at least this much, whatever its gas. */
export const MIN_FEE_UMEC = 10_000;
/** Chain minimum gas price (umec per gas). */
export const GAS_PRICE_UMEC = 0.02;
export const GAS_MULTIPLIER = 1.4;

export const txLink = (hash: string) => TX_LINK.replace("{hash}", hash);

export function formatMec(umec: string | bigint): string {
  const v = BigInt(umec);
  const whole = v / 10n ** BigInt(DECIMALS);
  const frac = (v % 10n ** BigInt(DECIMALS)).toString().padStart(DECIMALS, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac} MEC` : `${whole} MEC`;
}
