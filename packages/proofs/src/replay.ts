import { type AuditBundle, type OnChain, verifyBundle } from "./verify.js";
import { tallyPreferences } from "./tally.js";

/** Change a single paid preference on a copy. Never modify the signed original. */
export function changeVote(bundle: AuditBundle, chain: OnChain, preferred?: string) {
  const changed = structuredClone(bundle);
  const rounds = new Map(chain.rounds.map((r) => [r.round, r]));
  for (const batch of changed.batches) {
    if (rounds.get(batch.round)?.batches[batch.index]?.status !== "accepted") continue;
    for (const row of batch.rows) {
      if (!row.accepted || row.gold) continue;
      const answer = row.answer as { chosen_id: string; displayed_order: string[] };
      const before = answer.chosen_id;
      if (preferred && before !== preferred) continue;
      const after = answer.displayed_order.find((id) => id !== before);
      if (!after) continue;
      answer.chosen_id = after;
      const report = verifyBundle(changed, chain);
      const tally = tallyPreferences(changed, chain);
      return { report, tally, before, after, task: row.task_id };
    }
  }
  throw new Error("No paid preference available to change.");
}
