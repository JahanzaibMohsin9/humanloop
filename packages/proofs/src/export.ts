import { type AuditBundle, type OnChain, verifyBundle } from "./verify.js";
import { jcs } from "./jcs.js";
import { toHex, sha256 } from "./bytes.js";

interface Preference {
  prompt: string;
  responses: { id: string; text: string }[];
}

export interface TrainingRow {
  prompt: string;
  chosen: string;
  rejected: string | string[];
  task_id: string;
  displayed_order: string[];
  campaign: number;
  round: number;
}

/** Always re-check inputs. A caller-supplied "verified" flag cannot authorize an export. */
export function verifiedExport(bundle: AuditBundle, chain: OnChain) {
  if (!chain.certificate) throw new Error("A closed campaign certificate is required.");
  const report = verifyBundle(bundle, chain);
  if (!report.ok) throw new Error(report.problems[0]);
  if (!bundle.gold) throw new Error("No answer key to distinguish quality checks from training data.");
  const items = new Map(bundle.items.map((i) => [i.task_id, i.item as Preference]));
  const rounds = new Map(chain.rounds.map((r) => [r.round, r]));
  const rows: TrainingRow[] = [];
  for (const batch of bundle.batches) {
    if (rounds.get(batch.round)?.batches[batch.index]?.status !== "accepted") continue;
    for (const row of batch.rows) {
      if (!row.accepted || row.gold) continue;
      const item = items.get(row.task_id);
      const { chosen_id, displayed_order } = row.answer as { chosen_id: string; displayed_order: string[] };
      if (
        !item ||
        typeof item.prompt !== "string" ||
        !Array.isArray(item.responses) ||
        item.responses.length < 2 ||
        item.responses.some((r) => typeof r.text !== "string" || typeof r.id !== "string")
      ) {
        throw new Error("Invalid preference item " + row.task_id);
      }
      const ids = new Set(item.responses.map((r) => r.id));
      const chosen = item.responses.find((r) => r.id === chosen_id);
      if (
        !chosen ||
        ids.size !== item.responses.length ||
        !Array.isArray(displayed_order) ||
        displayed_order.length !== ids.size ||
        new Set(displayed_order).size !== ids.size ||
        displayed_order.some((id) => !ids.has(id))
      )
        throw new Error("Invalid choice or ordering for " + row.task_id);
      const rest = item.responses.filter((r) => r.id !== chosen_id).map((r) => r.text);
      rows.push({
        prompt: item.prompt,
        chosen: chosen.text,
        rejected: rest.length === 1 ? rest[0] : rest,
        task_id: row.task_id,
        displayed_order,
        campaign: bundle.cid,
        round: batch.round,
      });
    }
  }
  if (rows.length !== report.labels) throw new Error("Preference count differs from the certificate.");
  // Stable across different bundle orderings. No operator-only annotator pseudonym.
  const jsonl = rows
    .map((r) => JSON.stringify(r))
    .sort()
    .map((line) => line + "\n")
    .join("");
  return { jsonl, count: rows.length, digest: toHex(sha256(jsonl)) };
}

/** Compare multisets of training fields. The legacy endpoint adds a private-key-derived alias. */
export function matchesExport(expected: ReturnType<typeof verifiedExport>, text: string): boolean {
  const lines = (s: string) =>
    s.trim()
      ? s
          .trim()
          .split(/\r?\n/)
          .map((line) => {
            const { annotator: _alias, ...row } = JSON.parse(line);
            return toHex(sha256(jcs(row)));
          })
          .sort()
          .join(",")
      : "";
  try {
    return lines(expected.jsonl) === lines(text);
  } catch {
    return false;
  }
}
