import { test } from "node:test";
import assert from "node:assert/strict";
import { sha256, toHex } from "../src/bytes.js";
import { counterexample, qualityReview } from "../src/quality.js";
import { recorded, examples, fitVerified, score, contributions } from "../src/study.js";
import { checkPack, makePack } from "../src/pack.js";
import { TESTNET } from "../src/index.js";

test("quality review preserves source order and the exact certificate export", async () => {
  const original = recorded(7);
  const before = makePack(original.evidence);
  const { manifest: m, jsonl } = qualityReview(original);
  assert.equal(m.source_sha256, "4cfab8645f2caf13603ad4e2f82485072e3d01579e4167f58db3d3fd73fc79a4");
  assert.equal(m.subset_sha256, "c02ddc2e9a22b3848dbd8584e51bc07b08019e3bd4a557efb88bf300f3278474");
  assert.deepEqual([m.source_rows, m.subset_rows, m.excluded_rows, m.queued_prompts], [8, 2, 6, 3]);
  assert.deepEqual(
    m.prompts.filter((p) => p.keep).map((p) => p.lines),
    [[5, 6]],
  );
  assert.deepEqual(
    m.prompts.map((p) => p.flags),
    [["split", "incorrect"], ["split"], [], ["split", "sensitive"]],
  );
  assert.equal(m.recommendation, "Hold release");
  assert.equal(jsonl, original.file.jsonl.split("\n").slice(4, 6).join("\n") + "\n");
  assert.deepEqual(makePack(original.evidence), before);
  const src = { ...TESTNET, contract: original.report.contract };
  const checked = await checkPack(before, src);
  assert.deepEqual(qualityReview(checked).manifest, m);
  await assert.rejects(checkPack(before, src, undefined, new TextEncoder().encode(jsonl)), /differs/);
  assert.throws(() => qualityReview({ ...original, file: { ...original.file, jsonl } }), /original/);
});
test("the deterministic example only matches a known prompt and exact response", () => {
  const { manifest, rows } = qualityReview(recorded(7));
  assert.deepEqual(manifest.prompts[0].example, { input: [-6, -2], actual: 0, expected: -2, line: 7 });
  assert.equal(counterexample("another task", rows[6].chosen), null);
  assert.equal(counterexample(rows[6].prompt, rows[6].chosen + "\n"), null);
  assert.equal(counterexample(rows[7].prompt, rows[7].chosen), null);
});
test("one prompt cannot be held out and the excluded split votes cancel", () => {
  const original = recorded(7);
  const { jsonl } = qualityReview(original);
  const model = fitVerified(7, original.file.jsonl, true);
  assert.equal(model.count, 2);
  assert.equal(model.digest, toHex(sha256(jsonl)));
  assert.equal(model.source_digest, original.file.digest);
  assert.equal(model.folds.length, 0);
  const active = (weights: Map<string, number>) => new Map([...weights].filter(([, v]) => v !== 0));
  assert.deepEqual(active(model.weights), active(fitVerified(7, original.file.jsonl).weights));
  const reply = "is now now on";
  assert.equal(score(model.weights, reply), 6);
  assert.equal(
    contributions(model.weights, reply).reduce((n, t) => n + t.weight, 0),
    6,
  );
  assert.throws(() => fitVerified(7, jsonl, true), /blocked/);
});
test("review accounts for all campaigns including singleton and unrated prompts", () => {
  for (const cid of examples) {
    const data = recorded(cid);
    const { manifest: m } = qualityReview(data);
    assert.equal(m.prompts.length + m.unrated_prompts, data.report.prompts);
    assert.equal(m.source_rows, m.subset_rows + m.excluded_rows);
    assert.deepEqual(
      m.prompts.flatMap((p) => p.lines).sort((a, b) => a - b),
      Array.from({ length: m.source_rows }, (_, i) => i + 1),
    );
    assert.ok(m.prompts.every((p) => !p.keep || p.lines.length >= 2));
  }
  const { manifest: m } = qualityReview(recorded(8));
  assert.equal(m.unrated_prompts, 3);
  assert.equal(m.subset_rows, 0);
  assert.ok(m.prompts[0].flags.includes("sparse"));
});
