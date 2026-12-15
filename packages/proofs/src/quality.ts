import { sha256, toHex } from "./bytes.js";
import type { evaluate } from "./pack.js";
import type { TrainingRow } from "./export.js";

// Match the exact worked example. Never execute source supplied in a dataset.
const example =
  "def largest(nums):\n    best = 0\n    for n in nums:\n        if n > best:\n            best = n\n    return best";
const examplePrompt = "Write a Python function that returns the largest number in a list.";
const sensitive = /\b(?:recovery phrase|seed phrase|private key|mnemonic)\b/i;

export function counterexample(prompt: string, chosen: string) {
  if (prompt !== examplePrompt || chosen !== example) return null;
  const input = [-6, -2];
  const actual = input.reduce((best, n) => (n > best ? n : best), 0);
  return { input, actual, expected: Math.max(...input) };
}
export const reasons = {
  split: "Split vote",
  sparse: "Single vote",
  sensitive: "Wallet safety",
  incorrect: "Failed example",
} as const;
type Flag = keyof typeof reasons;
type Verified = ReturnType<typeof evaluate>;

// This is an analysis of an already reconstructed export, never a verification path.
export function qualityReview({ file, report }: Verified) {
  const digest = (text: string) => toHex(sha256(text));
  if (digest(file.jsonl) !== report.training_sha256) throw Error("Review requires the original training file.");
  const lines = file.jsonl ? file.jsonl.slice(0, -1).split("\n") : [];
  const rows: TrainingRow[] = lines.map((line) => JSON.parse(line));
  const byTask = new Map<string, number[]>();
  rows.forEach((row, i) => {
    if (!byTask.has(row.task_id)) byTask.set(row.task_id, []);
    byTask.get(row.task_id)!.push(i);
  });
  const selected = new Set<number>();
  const prompts = report.tally.items.map((item) => {
    const indices = byTask.get(item.task_id) ?? [];
    if (indices.length !== item.total) throw Error("Review vote count mismatch.");
    const flags: Flag[] = [];
    if (Object.values(item.votes).filter((n) => n > 0).length > 1) flags.push("split");
    if (item.total < 2) flags.push("sparse");
    if (sensitive.test(item.prompt)) flags.push("sensitive");
    const failing = indices.find((i) => counterexample(item.prompt, rows[i].chosen));
    const check = failing === undefined ? null : counterexample(item.prompt, rows[failing].chosen);
    if (check) flags.push("incorrect");
    if (!flags.length) for (const i of indices) selected.add(i);
    return {
      task_id: item.task_id,
      prompt: item.prompt,
      votes: item.votes,
      lines: indices.map((i) => i + 1),
      flags,
      example: check && { ...check, line: failing! + 1 },
      keep: !flags.length,
    };
  });
  if (byTask.size !== prompts.length || lines.length !== file.count) throw Error("Review coverage mismatch.");
  const jsonl = lines.map((s, i) => (selected.has(i) ? s + "\n" : "")).join("");
  const excluded = prompts.filter((p) => !p.keep).length;
  const unrated = report.prompts - prompts.length;
  const manifest = {
    format: "humanloop/quality-review/v1",
    campaign: report.campaign,
    dataset_root: report.dataset_root,
    policy:
      "Retrospective. Keep all rows for tasks with at least two unanimous votes and no flags. Lines start at 1. Preserve original order.",
    checks:
      "Wallet terms in prompts (recovery phrase, seed phrase, private key, mnemonic) and one exact largest-number example. No general correctness or safety guarantee.",
    source_sha256: file.digest,
    subset_sha256: digest(jsonl),
    source_rows: rows.length,
    subset_rows: selected.size,
    excluded_rows: rows.length - selected.size,
    queued_prompts: excluded,
    unrated_prompts: unrated,
    recommendation: excluded || unrated || !selected.size ? "Hold release" : "Review before release",
    prompts,
  };
  return { manifest, jsonl, rows };
}
