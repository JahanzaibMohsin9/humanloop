import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { encodeSecp256k1Pubkey, Secp256k1HdWallet } from "@cosmjs/amino";
import { SigningCosmWasmClient, CosmWasmClient } from "@cosmjs/cosmwasm";
import { fromBase64 } from "@cosmjs/encoding";
import { DirectSecp256k1HdWallet, EncodeObject } from "@cosmjs/proto-signing";
import { Account, DeliverTxResponse, StdFee } from "@cosmjs/stargate";
import {
  CHAIN_ID,
  DENOM,
  DEPLOYMENTS_FILE,
  GAS_MULTIPLIER,
  GAS_PRICE_UMEC,
  LCD,
  MIN_FEE_UMEC,
  PREFIX,
  RECORDS_FILE,
  RPC,
  txLink,
} from "./config.js";

// ── Accounts ────────────────────────────────────────────────────────────────
// ME testnet stores accounts as /ethermint.types.v1.EthAccount, which stock
// CosmJS can't decode. Read them from the LCD instead.

interface LcdAccount {
  "@type": string;
  address?: string;
  account_number?: string;
  sequence?: string;
  pub_key?: { "@type": string; key: string } | null;
  base_account?: LcdAccount;
}

export async function getMeAccount(address: string): Promise<Account | null> {
  let res: Response | null = null;
  let lastErr: unknown;
  for (let i = 0; i < 5; i++) {
    try {
      res = await fetch(`${LCD}/cosmos/auth/v1beta1/accounts/${address}`, {
        signal: AbortSignal.timeout(20_000),
      });
      break;
    } catch (e) {
      lastErr = e;
      await new Promise((r) => setTimeout(r, 1000 * (i + 1)));
    }
  }
  if (!res) throw lastErr;
  if (res.status === 404) return null;
  const body = (await res.json()) as { account?: LcdAccount; code?: number; message?: string };
  if (!body.account) {
    if (body.code === 5 || /not found/i.test(body.message ?? "")) return null;
    throw new Error(`account query failed: ${JSON.stringify(body)}`);
  }
  const acc = body.account.base_account ?? body.account;
  return {
    address: acc.address ?? address,
    accountNumber: Number(acc.account_number ?? 0),
    sequence: Number(acc.sequence ?? 0),
    pubkey: acc.pub_key?.key ? encodeSecp256k1Pubkey(fromBase64(acc.pub_key.key)) : null,
  };
}

function patchAccounts<T extends CosmWasmClient>(client: T): T {
  (client as unknown as { getAccount: (a: string) => Promise<Account | null> }).getAccount =
    getMeAccount;
  return client;
}

// ── Keys ────────────────────────────────────────────────────────────────────

export function mnemonicFor(name: string): string {
  const key = `${name.toUpperCase()}_MNEMONIC`;
  const m = process.env[key];
  if (!m) throw new Error(`${key} is not set in scripts/.env (run: npm run keygen -- ${name})`);
  return m.trim();
}

export async function walletFor(name: string) {
  const mnemonic = mnemonicFor(name);
  const direct = await DirectSecp256k1HdWallet.fromMnemonic(mnemonic, { prefix: PREFIX });
  const amino = await Secp256k1HdWallet.fromMnemonic(mnemonic, { prefix: PREFIX });
  const [{ address, pubkey }] = await direct.getAccounts();
  return { direct, amino, address, pubkey };
}

// ── Clients ─────────────────────────────────────────────────────────────────

export async function queryClient() {
  return patchAccounts(await CosmWasmClient.connect(RPC));
}

export async function signingClient(name: string) {
  const w = await walletFor(name);
  let client: SigningCosmWasmClient | null = null;
  let lastErr: unknown;
  for (let i = 0; i < 4; i++) {
    try {
      client = patchAccounts(await SigningCosmWasmClient.connectWithSigner(RPC, w.direct));
      break;
    } catch (e) {
      lastErr = e;
      await new Promise((r) => setTimeout(r, 1200 * (i + 1)));
    }
  }
  if (!client) throw lastErr;
  const chainId = await client.getChainId();
  if (chainId !== CHAIN_ID) throw new Error(`connected to ${chainId}, expected ${CHAIN_ID}`);
  return { client, address: w.address, wallet: w };
}

// ── Fees ────────────────────────────────────────────────────────────────────

/** max(10,000 umec, ceil(gas × 0.02)): anything lower is rejected in CheckTx. */
export function feeFor(gas: number): StdFee {
  const amount = Math.max(MIN_FEE_UMEC, Math.ceil(gas * GAS_PRICE_UMEC));
  return { amount: [{ denom: DENOM, amount: String(amount) }], gas: String(gas) };
}

/**
 * Simulates, applies a safety multiplier, pays the floor-aware fee and
 * broadcasts. With `forceGas`, skips simulation so that a tx the contract will
 * reject still lands on chain (useful as a "rejection" run record).
 */
export async function send(
  client: SigningCosmWasmClient,
  sender: string,
  msgs: EncodeObject[],
  memo = "",
  forceGas?: number,
): Promise<DeliverTxResponse> {
  const gas = forceGas ?? Math.ceil((await client.simulate(sender, msgs, memo)) * GAS_MULTIPLIER);
  return client.signAndBroadcast(sender, msgs, feeFor(gas), memo);
}

export function eventAttr(res: DeliverTxResponse, type: string, key: string): string | undefined {
  for (const ev of res.events) {
    if (ev.type !== type) continue;
    const a = ev.attributes.find((x) => x.key === key);
    if (a) return a.value;
  }
  return undefined;
}

// ── Run records & deployments (tracked in git: they are submission evidence) ─

const RECORDS = RECORDS_FILE;
const DEPLOYMENTS = DEPLOYMENTS_FILE;

export interface RunRecord {
  step: string;
  ok: boolean;
  tx_hash: string;
  height: number;
  gas_used: string;
  link: string;
  time: string;
  details?: Record<string, unknown>;
}

function readJson<T>(file: string, fallback: T): T {
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as T) : fallback;
}

function writeJson(file: string, value: unknown) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value, null, 2) + "\n");
}

export function record(step: string, res: DeliverTxResponse, details?: Record<string, unknown>) {
  const doc = readJson<{ network: string; records: RunRecord[] }>(RECORDS, {
    network: CHAIN_ID,
    records: [],
  });
  const rec: RunRecord = {
    step,
    ok: res.code === 0,
    tx_hash: res.transactionHash,
    height: res.height,
    gas_used: res.gasUsed.toString(),
    link: txLink(res.transactionHash),
    time: new Date().toISOString(),
    ...(details ? { details } : {}),
  };
  doc.records.push(rec);
  writeJson(RECORDS, doc);
  return rec;
}

export function loadDeployments(): Record<string, Record<string, unknown>> {
  return readJson(DEPLOYMENTS, {});
}

export function saveDeployment(name: string, value: Record<string, unknown>) {
  const all = loadDeployments();
  all[name] = value;
  writeJson(DEPLOYMENTS, all);
}

export function contractAddress(name: string): string {
  const d = loadDeployments()[name];
  if (!d?.address) throw new Error(`no deployment "${name}" in ${DEPLOYMENTS}`);
  return d.address as string;
}
