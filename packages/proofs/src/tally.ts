// Preference results recomputed from an audit bundle. Anyone gets the same
// numbers: only rows the contract paid for count (accepted rows of accepted
// batches, gold excluded), and the bootstrap uses a fixed seed.
//
// "Systems": when a requester gives the same response id to the same model in
// every item (e.g. "model-a"), wins are also tallied per id across items, with
// a 95% bootstrap confidence interval that resamples items.
import type { AuditBundle, OnChain } from "./verify.js";

export interface ItemTally {
  task_id: string;
  prompt: string;
  votes: Record<string, number>;
  total: number;
  /** Response id with the most votes; null on a tie or no votes. */
  winner: string | null;
}

export interface SystemTally {
  id: string;
  /** Items this id appears in that received votes. */
  items: number;
  /** Votes cast on those items. */
  shown: number;
  wins: number;
  win_rate: number;
  ci95: [number, number];
}

export interface PreferenceTally {
  rows: number;
  items: ItemTally[];
  /** Empty unless some response id appears in at least 2 voted items. */
  systems: SystemTally[];
  /** Share of votes for whichever response was displayed first (≈ 1/k with no position bias). */
  first_shown_rate: number | null;
  bootstrap: { resamples: number; seed: number };
}

interface Answer {
  chosen_id?: string;
  displayed_order?: string[];
}
interface Item {
  prompt?: string;
  responses?: { id: string; text: string }[];
}

/** mulberry32: tiny seeded PRNG so every verifier draws the same resamples. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const quantile = (sorted: number[], q: number) => {
  if (!sorted.length) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
};

export function tallyPreferences(bundle: AuditBundle, chain: Pick<OnChain, "rounds">, opts: { resamples?: number; seed?: number } = {}): PreferenceTally {
  const resamples = opts.resamples ?? 2000;
  const seed = opts.seed ?? 1;
  const status = new Map<string, string>();
  for (const r of chain.rounds) r.batches.forEach((b, i) => status.set(`${r.round}:${i}`, b.status));

  const itemOf = new Map(bundle.items.map((i) => [i.task_id, i.item as Item]));
  const votes = new Map<string, Map<string, number>>();
  let rows = 0;
  let firstShown = 0;
  let withOrder = 0;
  for (const b of bundle.batches) {
    if (status.get(`${b.round}:${b.index}`) !== "accepted") continue;
    for (const row of b.rows) {
      if (!row.accepted || row.gold) continue;
      const ans = row.answer as Answer;
      const item = itemOf.get(row.task_id);
      if (!item?.responses || typeof ans?.chosen_id !== "string") continue;
      if (!item.responses.some((r) => r.id === ans.chosen_id)) continue;
      rows++;
      const v = votes.get(row.task_id) ?? new Map(item.responses.map((r) => [r.id, 0]));
      v.set(ans.chosen_id, (v.get(ans.chosen_id) ?? 0) + 1);
      votes.set(row.task_id, v);
      if (Array.isArray(ans.displayed_order) && ans.displayed_order.length) {
        withOrder++;
        if (ans.displayed_order[0] === ans.chosen_id) firstShown++;
      }
    }
  }

  const items: ItemTally[] = [...votes.entries()]
    .map(([task_id, v]) => {
      const total = [...v.values()].reduce((a, b) => a + b, 0);
      const best = Math.max(...v.values());
      const leaders = [...v.entries()].filter(([, n]) => n === best);
      return {
        task_id,
        prompt: itemOf.get(task_id)?.prompt ?? "",
        votes: Object.fromEntries([...v.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
        total,
        winner: total > 0 && leaders.length === 1 ? leaders[0][0] : null,
      };
    })
    .sort((a, b) => (a.task_id < b.task_id ? -1 : 1));

  // Per-system totals over a list of items (with repeats, for the bootstrap).
  const ids = new Map<string, number>();
  for (const it of items) for (const id of Object.keys(it.votes)) ids.set(id, (ids.get(id) ?? 0) + 1);
  const systemIds = [...ids.entries()].filter(([, n]) => n >= 2).map(([id]) => id).sort();
  const rate = (sample: ItemTally[], id: string) => {
    let wins = 0;
    let shown = 0;
    for (const it of sample) {
      if (!(id in it.votes)) continue;
      wins += it.votes[id];
      shown += it.total;
    }
    return shown ? wins / shown : NaN;
  };
  const rand = rng(seed);
  const draws = new Map(systemIds.map((id) => [id, [] as number[]]));
  if (systemIds.length) {
    for (let r = 0; r < resamples; r++) {
      const sample = items.map(() => items[Math.floor(rand() * items.length)]);
      for (const id of systemIds) {
        const x = rate(sample, id);
        if (!Number.isNaN(x)) draws.get(id)!.push(x);
      }
    }
  }
  const systems: SystemTally[] = systemIds
    .map((id) => {
      const mine = items.filter((it) => id in it.votes);
      const wins = mine.reduce((n, it) => n + it.votes[id], 0);
      const shown = mine.reduce((n, it) => n + it.total, 0);
      const d = draws.get(id)!.sort((a, b) => a - b);
      return { id, items: mine.length, shown, wins, win_rate: shown ? wins / shown : 0, ci95: [quantile(d, 0.025), quantile(d, 0.975)] as [number, number] };
    })
    .sort((a, b) => b.win_rate - a.win_rate || (a.id < b.id ? -1 : 1));

  return { rows, items, systems, first_shown_rate: withOrder ? firstShown / withOrder : null, bootstrap: { resamples, seed } };
}
