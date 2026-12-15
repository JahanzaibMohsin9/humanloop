import assert from "node:assert/strict";
import { test } from "node:test";
import { edits, examples, recorded, experiment, fitVerified, guidance, score } from "../src/study.js";
import { makePack, checkPack } from "../src/pack.js";
import { verifyBundle } from "../src/index.js";
import measured from "../test-vectors/scale.json" with { type: "json" };

test("every recorded example verifies offline and rebuilds an independent archive", async () => {
  let count = 0,
    checks = 0,
    tx = 0;
  for (const id of examples) {
    const { evidence: e, file } = recorded(id);
    const result = await checkPack(makePack(e), { contract: e.bundle.contract, chainId: e.bundle.chain_id });
    assert.equal(result.digest, file.digest);
    count += result.labels;
    tx += result.transactions;
    checks += verifyBundle(e.bundle, e.chain).checks.length;
  }
  assert.deepEqual([count, checks, tx], [18, 234, 18]);
  assert.throws(() => recorded(6), /checkpoint/);
});
test("every integrity experiment fails closed without changing the original", () => {
  const original = recorded(7).file.digest;
  for (const k of edits) assert.equal(experiment(k).blocked, true, k);
  assert.equal(recorded(7).file.digest, original);
  assert.equal(recorded(8).file.count, 1);
});
test("only the exact file can be used and whole prompts are kept out of training", () => {
  const { file } = recorded(7);
  const model = fitVerified(7, file.jsonl);
  assert.equal(model.folds.length, 4);
  assert.deepEqual(
    model.folds.map((f) => [f.votes, f.matched, f.tied]),
    [
      [2, 1, 0],
      [2, 1, 0],
      [2, 0, 2],
      [2, 0, 2],
    ],
  );
  assert.equal(score(model.weights, "is now"), 4);
  assert.equal(score(model.weights, "now now"), 2);
  assert.equal(score(model.weights, "moved from"), -4);
  for (const invalid of [
    file.jsonl.trim(),
    file.jsonl + "\n",
    file.jsonl.replace("meeting", "ballot"),
    recorded(3).file.jsonl,
  ])
    assert.throws(() => fitVerified(7, invalid), /blocked/);
  assert.throws(() => fitVerified(8, recorded(8).file.jsonl), /holdout/);
});
test("advisory includes incomplete coverage even for unrated prompts", () => {
  const r = guidance(recorded(7).report);
  assert.deepEqual([r.lacking, r.shortfall, r.split.length, r.uncertain], [4, 4, 3, true]);
  const missing = guidance(recorded(8).report);
  assert.equal(missing.shortfall, 11);
});
test("published synthetic measurements cover all sizes within round limits", () => {
  assert.equal(measured.source, "synthetic-local");
  assert.deepEqual(
    measured.results.map((r) => r.labels),
    [100, 1000, 10000],
  );
  for (const x of measured.results) {
    assert.equal(measured.repetitions, 5);
    assert.equal(x.samples.length, 5);
    assert.ok(
      x.samples.every(
        (s) => s.missing_row_detected && s.training_sha256 === x.training_sha256 && s.labels === x.labels,
      ),
    );
    for (const key of Object.keys(x.ranges) as (keyof typeof x.ranges)[]) {
      const ordered = x.samples.map((s) => s[key]).sort((a, b) => a - b);
      assert.equal(x[key], ordered[2]);
      assert.deepEqual(x.ranges[key], [ordered[0], ordered[4]]);
    }
    assert.ok(x.batches <= 50 * x.rounds && x.labels === 20 * x.batches);
    assert.ok(x.missing_row_detected && x.verify_ms > 0 && x.pack_bytes > 0 && x.peak_rss_mib > 0);
  }
});
