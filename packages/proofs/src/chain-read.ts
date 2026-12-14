// Reads everything the verifier needs straight from a Meta Earth node (LCD),
// so a check never depends on the HumanLoop server's word about the chain.
// Works in browsers (the public testnet LCD allows cross-origin reads) and in Node 18+.
import { toBase64, utf8 } from "./bytes.js";
import type { ChainEnrollment, ChainRound, OnChain } from "./verify.js";

export const TESTNET = {
  chainId: "mechain_400-1",
  lcd: "https://beta-hub-1317.explorer-testnet.me",
} as const;

export interface ChainSource {
  /** LCD (REST) base URL of any Meta Earth node. */
  lcd: string;
  /** The HumanLoop contract address. */
  contract: string;
  chainId?: string;
}

export class ChainReadError extends Error {
  constructor(
    message: string,
    public notFound = false,
  ) {
    super(message);
  }
}

/** One smart query against the contract; `null` when the contract says "not found". */
export async function smartQuery<T>(src: ChainSource, msg: unknown, fetchFn: typeof fetch = fetch): Promise<T | null> {
  const url = `${src.lcd.replace(/\/$/, "")}/cosmwasm/wasm/v1/contract/${src.contract}/smart/${encodeURIComponent(toBase64(utf8(JSON.stringify(msg))))}`;
  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetchFn(url);
      const text = await res.text();
      if (res.ok) return (JSON.parse(text) as { data: T }).data;
      if (/not found/i.test(text)) return null;
      lastErr = new ChainReadError(`${src.lcd} answered ${res.status}: ${text.slice(0, 200)}`);
      if (res.status < 500) break;
    } catch (e) {
      if (e instanceof Error && (e.name === "AbortError" || e.name === "TimeoutError")) throw e;
      lastErr = e;
    }
    await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
  }
  throw lastErr instanceof Error ? lastErr : new ChainReadError(String(lastErr));
}

/** Campaign, certificate, every round and every enrollment of one campaign, read from the node. */
export async function readOnChain(src: ChainSource, cid: number, fetchFn: typeof fetch = fetch): Promise<OnChain> {
  const q = <T>(msg: unknown) => smartQuery<T>(src, msg, fetchFn);
  const campaign = await q<OnChain["campaign"]>({ campaign: { cid } });
  if (!campaign) throw new ChainReadError(`campaign ${cid} not found on contract ${src.contract}`, true);
  const certificate = await q<NonNullable<OnChain["certificate"]>>({ certificate: { cid } });

  const rounds: ChainRound[] = [];
  for (;;) {
    const page = await q<{ rounds: ChainRound[] }>({ rounds: { cid, start_after: rounds.at(-1)?.round ?? null, limit: 10 } });
    rounds.push(...(page?.rounds ?? []));
    if (!page || page.rounds.length < 10) break;
  }
  const enrollments: ChainEnrollment[] = [];
  for (;;) {
    const page = await q<{ enrollments: ChainEnrollment[] }>({
      enrollments: { cid, start_after: enrollments.at(-1)?.enrollment_id ?? null, limit: 100 },
    });
    enrollments.push(...(page?.enrollments ?? []));
    if (!page || page.enrollments.length < 100) break;
  }
  return { campaign, certificate, rounds, enrollments, source: { lcd: src.lcd, contract: src.contract, chain_id: src.chainId } };
}
