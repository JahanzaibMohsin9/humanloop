// Everything the coordinator needs from the chain, behind one interface so the
// service can be tested against an in-memory fake (test/fake-chain.ts).
import { encodeSecp256k1Pubkey } from "@cosmjs/amino";
import { CosmWasmClient, SigningCosmWasmClient } from "@cosmjs/cosmwasm";
import { fromBase64, toUtf8 } from "@cosmjs/encoding";
import { DirectSecp256k1HdWallet } from "@cosmjs/proto-signing";
import { Account, StdFee } from "@cosmjs/stargate";
import { MsgExecuteContract } from "cosmjs-types/cosmwasm/wasm/v1/tx";
import type { ChainCertificate, ChainEnrollment, ChainRound, Ctx } from "@humanloop/proofs";
import type { Config } from "./config.js";

export interface ChainCampaign {
  id: number;
  requester: string;
  operator: string;
  arbiter?: string;
  title: string;
  item_root: string;
  terms_hash: string;
  gold_commitment: string;
  reward_per_task: string;
  max_tasks: number;
  max_tasks_per_worker: number;
  min_kyc_level: number;
  fee_bps: number;
  challenge_bond_bps: number;
  timing: { deadline: number; proposal_grace: number; settlement_window: number; resolve_timeout: number; grace: number };
  status: "open" | "closed" | "cancelled";
  ledger: Record<string, string>;
  stats: Record<string, number>;
  dataset_roots: string[];
  n_enrollments: number;
  n_rounds: number;
  created_at: number;
}

export interface CanEnroll {
  ok: boolean;
  code: string;
  reason: string;
  did: string | null;
  kyc_level: number | null;
  min_kyc_level: number | null;
  enrollment_id: number | null;
}

export interface BatchInput {
  enrollment_id: number;
  batch_seq: number;
  batch_root: string;
  submitted_count: number;
  accepted_count: number;
  gold_count: number;
  accepted_subtree: string;
  receipt_sig: string;
}

export interface TxSummary {
  hash: string;
  code: number;
  raw_log?: string;
  sender?: string;
  wasm: Record<string, string>;
}

export interface Chain {
  ctx: Ctx;
  operator: string;
  /** Latest block time, unix seconds. */
  now(): Promise<number>;
  config(): Promise<{ fee_bps: number; max_escrow_per_campaign: string; arbiters: string[] }>;
  campaign(cid: number): Promise<ChainCampaign | null>;
  enrollmentById(cid: number, eid: number): Promise<ChainEnrollment | null>;
  enrollments(cid: number): Promise<ChainEnrollment[]>;
  rounds(cid: number): Promise<ChainRound[]>;
  round(cid: number, round: number): Promise<(ChainRound & { proposed_at: number }) | null>;
  certificate(cid: number): Promise<ChainCertificate | null>;
  canEnroll(cid: number, address: string): Promise<CanEnroll>;
  tx(hash: string): Promise<TxSummary | null>;
  proposeRound(cid: number, batches: BatchInput[]): Promise<{ round: number; txHash: string }>;
  finalizeRound(cid: number, round: number): Promise<{ txHash: string }>;
}

// ── Live chain ──────────────────────────────────────────────────────────────

const MIN_FEE_UMEC = 10_000;
const GAS_PRICE_UMEC = 0.02;

function feeFor(gas: number, denom: string): StdFee {
  return { amount: [{ denom, amount: String(Math.max(MIN_FEE_UMEC, Math.ceil(gas * GAS_PRICE_UMEC))) }], gas: String(gas) };
}

/** ME stores accounts as EthAccount, which stock CosmJS can't decode. */
async function getMeAccount(lcd: string, address: string): Promise<Account | null> {
  const res = await fetch(`${lcd}/cosmos/auth/v1beta1/accounts/${address}`);
  if (res.status === 404) return null;
  const body = (await res.json()) as { account?: any; code?: number; message?: string };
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

function patchAccounts<T extends CosmWasmClient>(client: T, lcd: string): T {
  (client as unknown as { getAccount: (a: string) => Promise<Account | null> }).getAccount = (a) => getMeAccount(lcd, a);
  return client;
}

/** Errors that will not change on retry: the contract answered, or the thing isn't there. */
const DETERMINISTIC = /not found|query wasm contract failed|invalid|unknown variant|parse|Unauthorized/i;

/** Retries a read up to 3 times (0.5 s, 1.5 s) when the node failed rather than the query. */
export async function withRetry<T>(f: () => Promise<T>, delays = [500, 1500]): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await f();
    } catch (e) {
      if (i >= delays.length || DETERMINISTIC.test(String(e))) throw e;
      await new Promise((r) => setTimeout(r, delays[i]));
    }
  }
}

export async function liveChain(cfg: Config): Promise<Chain> {
  const wallet = await DirectSecp256k1HdWallet.fromMnemonic(cfg.operatorMnemonic, { prefix: "me" });
  const [{ address: operator }] = await wallet.getAccounts();
  const client = patchAccounts(await SigningCosmWasmClient.connectWithSigner(cfg.rpc, wallet), cfg.lcd);
  const chainId = await client.getChainId();
  if (chainId !== cfg.chainId) throw new Error(`connected to ${chainId}, expected ${cfg.chainId}`);
  const contract = cfg.contract;
  // The public testnet nodes sometimes fail or stall a request; reads are retried.
  const q = <T>(msg: unknown) => withRetry(() => client.queryContractSmart(contract, msg) as Promise<T>);

  // One operator tx at a time, so account sequences never collide.
  let queue: Promise<unknown> = Promise.resolve();
  const exec = (msg: unknown, memo: string) => {
    const run = async () => {
      const m = {
        typeUrl: "/cosmwasm.wasm.v1.MsgExecuteContract",
        value: MsgExecuteContract.fromPartial({ sender: operator, contract, msg: toUtf8(JSON.stringify(msg)), funds: [] }),
      };
      const gas = Math.ceil((await client.simulate(operator, [m], memo)) * 1.4);
      const res = await client.signAndBroadcast(operator, [m], feeFor(gas, cfg.denom), memo);
      if (res.code !== 0) throw new Error(`tx ${res.transactionHash} failed: ${res.rawLog}`);
      return res;
    };
    const p = queue.then(run, run);
    queue = p.catch(() => undefined);
    return p;
  };

  return {
    ctx: { chainId, contract },
    operator,
    async now() {
      const b = await withRetry(() => client.getBlock());
      return Math.floor(new Date(b.header.time).getTime() / 1000);
    },
    config: () => q({ config: {} }),
    async campaign(cid) {
      try {
        return await q<ChainCampaign>({ campaign: { cid } });
      } catch (e) {
        if (/not found/i.test(String(e))) return null;
        throw e;
      }
    },
    enrollmentById: (cid, enrollment_id) => q({ enrollment_by_id: { cid, enrollment_id } }),
    async enrollments(cid) {
      const out: ChainEnrollment[] = [];
      for (;;) {
        const page = await q<{ enrollments: ChainEnrollment[] }>({
          enrollments: { cid, start_after: out.at(-1)?.enrollment_id ?? null, limit: 100 },
        });
        out.push(...page.enrollments);
        if (page.enrollments.length < 100) return out;
      }
    },
    async rounds(cid) {
      const out: ChainRound[] = [];
      for (;;) {
        const page = await q<{ rounds: ChainRound[] }>({ rounds: { cid, start_after: out.at(-1)?.round ?? null, limit: 10 } });
        out.push(...page.rounds);
        if (page.rounds.length < 10) return out;
      }
    },
    async round(cid, round) {
      try {
        return await q({ round: { cid, round } });
      } catch (e) {
        if (/not found/i.test(String(e))) return null;
        throw e;
      }
    },
    certificate: (cid) => q({ certificate: { cid } }),
    canEnroll: (cid, address) => q({ can_enroll: { cid, address } }),
    async tx(hash) {
      const r = await withRetry(async () => {
        const r = await fetch(`${cfg.lcd}/cosmos/tx/v1beta1/txs/${hash}`, { signal: AbortSignal.timeout(15_000) });
        if (r.status >= 500) throw new Error(`LCD answered ${r.status}`);
        return r;
      });
      if (!r.ok) return null;
      const { tx, tx_response: t } = (await r.json()) as any;
      const wasm: Record<string, string> = {};
      for (const ev of t.events ?? []) {
        if (ev.type !== "wasm") continue;
        for (const a of ev.attributes) if (!(a.key in wasm)) wasm[a.key] = a.value;
      }
      return { hash, code: t.code, raw_log: t.code ? t.raw_log : undefined, sender: tx?.body?.messages?.[0]?.sender, wasm };
    },
    async proposeRound(cid, batches) {
      const res = await exec({ propose_round: { cid, batches } }, `HumanLoop: round for campaign ${cid}`);
      const round = res.events.flatMap((e) => (e.type === "wasm" ? e.attributes : [])).find((a) => a.key === "round")?.value;
      return { round: Number(round), txHash: res.transactionHash };
    },
    async finalizeRound(cid, round) {
      const res = await exec({ finalize_round: { cid, round } }, `HumanLoop: pay round ${round} of campaign ${cid}`);
      return { txHash: res.transactionHash };
    },
  };
}
