import { qualityReview } from "./quality.js";
import { fingerprint } from "./provenance.js";
import { checkpoint, verifyBlocks, recordsFor } from "./blocks.js";
import { evaluate, type Evidence } from "./pack.js";
import { changeVote } from "./replay.js";
import { verifyBundle } from "./verify.js";
import { type TrainingRow } from "./export.js";
import { toHex, sha256 } from "./bytes.js";
import seven from "../test-vectors/campaign7.json" with { type: "json" };
import terms from "../test-vectors/terms7.json" with { type: "json" };
import other from "../test-vectors/closed.json" with { type: "json" };

export const examples = [7, 8, 11, 3, 4];
export function recorded(cid: number) {
  const source: Evidence =
    cid === 7
      ? { chain: seven.chain as Evidence["chain"], bundle: seven.bundle as Evidence["bundle"], terms }
      : (other as unknown as Record<number, Evidence>)[cid];
  const pin = checkpoint(cid);
  if (!source || !pin || fingerprint(source.chain) !== pin.state)
    throw Error("No matching checkpoint for this campaign.");
  const records = verifyBlocks(cid, recordsFor(cid));
  const evidence = structuredClone(source);
  return { ...evaluate(evidence), evidence, records };
}

export const edits = ["Flip one vote", "Delete a row", "Add a vote", "Include rejected work"] as const;
export type Edit = (typeof edits)[number];
export function experiment(which: Edit) {
  const {
    evidence: { bundle, chain },
    report,
    file,
  } = recorded(7);
  const original = report.tally.systems.map((v) => v.wins);
  const [a, b] = original;
  if (which === "Flip one vote") {
    const changed = changeVote(bundle, chain, "model-a");
    const counts = report.tally.systems.map((s) => changed.tally.systems.find((t) => s.id === t.id)!.wins);
    return {
      plain: counts.join(" – ") + " · tie",
      proof: "Invalid answer signature",
      blocked: changed.report.problems.some((p) => p.includes("bad answer signature")),
      detail: "The changed choice no longer matches the enrolled key. The signed result stays " + a + " to " + b + ".",
    };
  }
  if (which === "Add a vote") {
    const batch = bundle.batches[0];
    const forged = structuredClone(batch.rows.find((r) => r.accepted && !r.gold)!);
    forged.nonce = "invented-vote";
    batch.rows.push(forged);
    const result = verifyBundle(bundle, chain);
    return {
      plain: file.count + 1 + " rows",
      proof: "No valid signature",
      blocked: !result.ok && result.problems.some((p) => p.includes("bad answer signature")),
      detail: "Copying a signature onto a new vote fails the signature and batch checks.",
    };
  }
  if (which === "Include rejected work") {
    const test = recorded(8);
    const copy = test.evidence;
    const rejected = copy.chain.rounds
      .flatMap((r) => r.batches)
      .find((b) => b.status === "rejected" && b.challenge?.outcome === "upheld")!;
    const before = test.file.count;
    rejected.status = "accepted";
    const audit = verifyBundle(copy.bundle, copy.chain);
    return {
      plain: before + rejected.accepted_count - rejected.gold_count + " potential labels",
      proof: "Settlement mismatch",
      blocked: !audit.ok,
      detail:
        "In campaign 8, treating the disputed batch as accepted conflicts with the certified roots. Only " +
        before +
        " paid preference belongs in the export.",
    };
  }
  const shortened = file.jsonl.slice(file.jsonl.indexOf("\n") + 1);
  return {
    plain: file.count - 1 + " rows",
    proof: "Export digest changed",
    blocked: toHex(sha256(shortened)) !== file.digest,
    detail:
      "One preference disappeared from the file. Reconstructing the signed votes still gives " + file.count + " rows.",
  };
}

// A deliberately small, inspectable, pairwise linear model. One update per
// preference. Each distinct term gets +1 for chosen and -1 for rejected.
function tokens(text: string) {
  return [...new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])];
}
function train(rows: TrainingRow[]) {
  const weights = new Map<string, number>();
  for (const row of rows) {
    if (typeof row.rejected !== "string") throw Error("This lab needs two responses per item.");
    for (const [text, sign] of [
      [row.chosen, 1],
      [row.rejected, -1],
    ] as const)
      for (const word of tokens(text)) weights.set(word, (weights.get(word) ?? 0) + sign);
  }
  return weights;
}
export function score(weights: Map<string, number>, text: string) {
  const words = tokens(text);
  return words.reduce((sum, w) => sum + (weights.get(w) ?? 0), 0);
}

export function contributions(weights: Map<string, number>, text: string) {
  return tokens(text)
    .map((word) => ({ word, weight: weights.get(word) ?? 0 }))
    .filter((t) => t.weight !== 0);
}
export function fitVerified(cid: number, input: string, subset = false) {
  const dataset = recorded(cid);
  const { file } = dataset;
  if (input !== file.jsonl) throw Error("Training blocked. The supplied rows differ from the signed export.");
  const analysis = subset ? qualityReview(dataset) : null;
  const text = analysis?.jsonl ?? input;
  if (!text) throw Error("No pairs meet the review policy.");
  const rows: TrainingRow[] = text
    .trim()
    .split("\n")
    .map((s) => JSON.parse(s));
  const groups = [...new Set(rows.map((row) => row.prompt))];
  if (!subset && groups.length < 2) throw Error("At least two distinct prompts are needed for a holdout.");
  // No votes on a held-out prompt enter that fold, including counter-votes.
  const folds = (groups.length < 2 ? [] : groups).map((prompt) => {
    const model = train(rows.filter((r) => r.prompt !== prompt));
    const votes = rows.filter((r) => r.prompt === prompt);
    const margins = votes.map((r) => score(model, r.chosen) - score(model, r.rejected as string));
    return {
      prompt,
      votes: votes.length,
      matched: margins.filter((x) => x > 0).length,
      tied: margins.filter((x) => x === 0).length,
    };
  });
  const weights = train(rows);
  return {
    cid,
    digest: analysis?.manifest.subset_sha256 ?? file.digest,
    source_digest: file.digest,
    subset,
    count: rows.length,
    folds,
    weights,
  };
}
export function guidance(tally: ReturnType<typeof evaluate>["report"]) {
  const { items, systems } = tally.tally;
  const split = items.filter((i) => Object.values(i.votes).filter(Boolean).length > 1);
  const lacking = items.filter((i) => i.total < 3).length + tally.prompts - items.length;
  const leader = systems[0];
  return {
    split,
    lacking,
    uncertain: !leader || leader.ci95[0] <= 0.5,
    shortfall: items.reduce((sum, i) => sum + Math.max(0, 3 - i.total), 0) + 3 * (tally.prompts - items.length),
  };
}
