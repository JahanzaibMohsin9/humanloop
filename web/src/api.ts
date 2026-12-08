// Coordinator client. Worker calls carry X-HL-Auth: a session-key signature
// over (method, path, cid, enrollment id, time); see proofs apiDigest.
import { Ctx, apiDigest, signDigest, toBase64 } from "@humanloop/proofs";

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  // Reads are retried once: the testnet node behind the coordinator sometimes fails a request.
  if (method === "GET") {
    try {
      return await requestOnce<T>(method, path, body, headers);
    } catch (e) {
      if (!(e instanceof TypeError) && !(e instanceof ApiError && e.status >= 500)) throw e;
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  return requestOnce<T>(method, path, body, headers);
}

async function requestOnce<T>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...headers },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data: any = text;
  try {
    data = JSON.parse(text);
  } catch {
    /* plain text */
  }
  if (!res.ok) throw new ApiError(res.status, data?.error ?? "error", data?.message ?? `request failed (${res.status})`);
  return data as T;
}

export const get = <T>(path: string, headers?: Record<string, string>) => request<T>("GET", path, undefined, headers);
export const post = <T>(path: string, body: unknown, headers?: Record<string, string>) => request<T>("POST", path, body, headers);

export interface Info {
  chain_id: string;
  contract: string;
  operator: string;
  lcd: string;
  denom: string;
}

let infoPromise: Promise<Info> | null = null;
export const info = () => (infoPromise ??= get<Info>("/api/info"));
export const ctxOf = (i: Info): Ctx => ({ chainId: i.chain_id, contract: i.contract });

export interface Campaign {
  cid: number;
  title: string;
  instructions: string;
  requester: string;
  arbiter?: string | null;
  status: "open" | "closed" | "cancelled";
  reward_per_task: string;
  max_tasks: number;
  max_tasks_per_worker: number;
  min_kyc_level: number;
  deadline: number;
  proposal_grace: number;
  settlement_window: number;
  resolve_timeout?: number;
  grace?: number;
  challenge_bond_bps: number;
  terms_hash: string;
  terms_text: string;
  license_id: string;
  assignee: string;
  items: number;
  answers_per_item: number;
  ledger: Record<string, string>;
  stats: Record<string, number>;
  n_enrollments: number;
  n_rounds: number;
  dataset_roots: string[];
  coordinator: { rows: number; workers: number };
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

export interface TxSummary {
  hash: string;
  code: number;
  raw_log?: string;
  wasm: Record<string, string>;
}

/** Polls until the tx is indexed (or ~60 s pass). */
export async function waitForTx(hash: string): Promise<TxSummary> {
  for (let i = 0; i < 30; i++) {
    try {
      return await get<TxSummary>(`/api/tx/${hash}`);
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 404)) throw e;
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error("The transaction did not appear on chain within a minute. Check the explorer, then reload.");
}

/** A signed-in worker: campaign, enrollment id and session key. */
export class WorkerApi {
  constructor(
    private ctx: Ctx,
    public cid: number,
    public eid: number,
    private privateKey: Uint8Array,
  ) {}

  private auth(method: string, path: string) {
    const ts = Math.floor(Date.now() / 1000);
    const sig = signDigest(this.privateKey, apiDigest(this.ctx, { method, path, cid: this.cid, enrollmentId: this.eid, ts }));
    return { "x-hl-auth": `${this.cid}.${this.eid}.${ts}.${toBase64(sig)}` };
  }
  get<T>(sub: string) {
    const path = `/api/campaigns/${this.cid}/work/${sub}`;
    return get<T>(path, this.auth("GET", path));
  }
  post<T>(sub: string, body: unknown) {
    const path = `/api/campaigns/${this.cid}/work/${sub}`;
    return post<T>(path, body, this.auth("POST", path));
  }
}

export const formatMec = (umec: string | number | bigint) => {
  const v = BigInt(umec);
  const whole = v / 100_000_000n;
  const frac = (v % 100_000_000n).toString().padStart(8, "0").replace(/0+$/, "");
  return `${whole}${frac ? "." + frac : ""} MEC`;
};

export const short = (s: string, n = 8) => (s.length > 2 * n + 1 ? `${s.slice(0, n)}…${s.slice(-n + 2)}` : s);
