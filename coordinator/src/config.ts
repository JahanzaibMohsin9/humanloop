import { config as loadEnv } from "dotenv";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const COORDINATOR_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const ROOT_DIR = path.resolve(COORDINATOR_DIR, "..");

export interface Config {
  port: number;
  host: string;
  dbPath: string;
  chainId: string;
  lcd: string;
  rpc: string;
  denom: string;
  contract: string;
  operatorMnemonic: string;
  /** Public base URL of this coordinator (used in gold_uri and exports). */
  publicUrl: string;
  /** Rows per batch before the worker is asked to confirm. */
  batchSize: number;
  /** Answers faster than this are rejected (reason "too_fast"). */
  timeFloorMs: number;
  /** How often the round loop runs. */
  loopSeconds: number;
  /** An unanswered task goes back to the pool after this long. */
  assignmentTtlSeconds: number;
  /** Secret for per-campaign annotator pseudonyms in the ML export. */
  nullifierSecret: string;
  /** Built web app to serve at /, if present. */
  webDist: string;
  /** Behind a reverse proxy (Fly.io, Railway): take the client IP from X-Forwarded-For. */
  trustProxy: boolean;
}

export function loadConfig(): Config {
  loadEnv({ path: path.join(COORDINATOR_DIR, ".env") });
  loadEnv({ path: path.join(ROOT_DIR, "scripts", ".env") });
  const env = process.env;
  let contract = env.HL_CONTRACT ?? "";
  const deployments = path.join(ROOT_DIR, "deployments", "testnet.json");
  if (!contract && existsSync(deployments)) contract = JSON.parse(readFileSync(deployments, "utf8")).humanloop?.address ?? "";
  const operatorMnemonic = (env.OPERATOR_MNEMONIC ?? env.DEPLOYER_MNEMONIC ?? "").trim();
  const port = Number(env.PORT ?? 8787);
  return {
    port,
    host: env.HOST ?? "127.0.0.1",
    dbPath: env.HL_DB ?? path.join(COORDINATOR_DIR, "data", "coordinator.db"),
    chainId: env.ME_CHAIN_ID ?? "mechain_400-1",
    lcd: env.ME_LCD ?? "https://beta-hub-1317.explorer-testnet.me",
    rpc: env.ME_RPC ?? "https://beta-hub-26657.explorer-testnet.me",
    denom: "umec",
    contract,
    operatorMnemonic,
    publicUrl: (env.PUBLIC_URL ?? `http://localhost:${port}`).replace(/\/$/, ""),
    batchSize: Number(env.HL_BATCH_SIZE ?? 5),
    timeFloorMs: Number(env.HL_TIME_FLOOR_MS ?? 3000),
    loopSeconds: Number(env.HL_LOOP_SECONDS ?? 30),
    assignmentTtlSeconds: Number(env.HL_ASSIGNMENT_TTL ?? 1800),
    nullifierSecret: env.HL_NULLIFIER_SECRET ?? operatorMnemonic,
    webDist: env.HL_WEB_DIST ?? path.join(ROOT_DIR, "web", "dist"),
    trustProxy: /^(1|true|yes)$/i.test(env.HL_TRUST_PROXY ?? ""),
  };
}
