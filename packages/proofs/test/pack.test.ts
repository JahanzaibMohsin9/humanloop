import { test } from "node:test";
import assert from "node:assert/strict";
import { unzipSync, zipSync } from "fflate";
import snapshot from "../test-vectors/campaign7.json" with { type: "json" };
import terms from "../test-vectors/terms7.json" with { type: "json" };
import { checkPack, makePack, recordsFor, verifyBlocks, evaluate, Evidence } from "../src/pack.js";
import {
  validateDeclaration,
  Declaration,
  verifyAttribution,
  decision,
  marker,
  inputDigest,
  utf8,
  sha256,
  toHex,
} from "../src/index.js";

const e: Evidence = { chain: snapshot.chain as Evidence["chain"], bundle: snapshot.bundle as Evidence["bundle"], terms };
const src = { contract: e.bundle.contract, chainId: e.bundle.chain_id };
test("browser and CLI share a reproducible archive and exact file check", async () => {
  const p = makePack(e);
  const { report, file } = evaluate(e);
  assert.deepEqual(report.quality, { correct: 3, attempted: 4 });
  assert.equal(report.unanimous, 1);
  assert.equal(report.cost_per_label_umec, "144375");
  assert.equal(report.preference_dids, 2);
  assert.deepEqual(makePack(e), p);
  const r = await checkPack(p, src, undefined, utf8(file.jsonl));
  assert.equal(r.transactions, 6);
  assert.equal(r.digest, file.digest);
  await assert.rejects(checkPack(p, src, undefined, utf8(file.jsonl.trim())), /Supplied training/);
  await assert.rejects(checkPack(p, { ...src, contract: "different" }), /Wrong network/);
  await assert.rejects(
    checkPack(p, src, async () => ({ ...e.chain, rounds: [] })),
    /Live campaign/,
  );
});
test("edited ZIP members, omissions and changes to the pinned state fail", async () => {
  const p = makePack(e);
  for (const path of [
    "training.jsonl",
    "evaluation-report.json",
    "chain.json",
    "block-proofs.json",
    "terms.txt",
    "manifest.json",
    "certificate.json",
  ]) {
    const files = unzipSync(p);
    delete files[path];
    await assert.rejects(checkPack(zipSync(files, { level: 0 }), src), path);
  }
  const edited = structuredClone(e);
  edited.chain.certificate!.rows_rejected++;
  assert.throws(() => makePack(edited), /checkpoint/);
});
test("all 18 records reproduce inclusion, execution and refusal codes", () => {
  const records = [3, 4, 7, 8, 11].flatMap((cid) => verifyBlocks(cid, recordsFor(cid)));
  assert.equal(records.length, 18);
  assert.equal(records.filter((r) => r.code !== 0).length, 5);
  const proofs = structuredClone(recordsFor(7));
  const last = proofs.at(-1)!;
  last.outcomes[last.index].used = "1";
  assert.throws(() => verifyBlocks(7, proofs), /Execution/);
  last.tx = "AA==";
  assert.throws(() => verifyBlocks(7, proofs), /inclusion/);
  assert.throws(() => verifyBlocks(7, proofs.slice(1)), /Missing/);
});
test("blinded mapping is bound to the exact inputs, rules, salt and terms", () => {
  const copy = structuredClone(e);
  const gold = new Set(e.bundle.gold!.file.items.map((i) => i.task_id));
  const items = e.bundle.items.filter((i) => !gold.has(i.task_id)).map((x) => x.item);
  const d: Declaration = {
    format: "humanloop/evaluation/v1",
    date: "2026-12-12",
    salt: "e".repeat(64),
    criteria: "Accuracy",
    rule: { min_win_percent: 55, votes_per_item: 3 },
    inputs: inputDigest(items),
    systems: ["model-a", "model-b"].map((id, i) => ({
      id,
      name: "Assistant " + i,
      version: "v1",
      settings: "temperature 0",
      prompt_sha256: "b".repeat(64),
    })),
  };
  const digest = validateDeclaration(d);
  copy.terms = terms + "\n" + marker + digest;
  copy.chain.campaign.terms_hash = copy.chain.certificate!.terms_hash = toHex(sha256(copy.terms));
  assert.equal(verifyAttribution(copy.chain, copy.bundle, copy.terms, d), digest);
  for (const changed of [
    { ...d, date: "2026-12-13" },
    { ...d, salt: "c".repeat(64) },
    { ...d, systems: d.systems.slice().reverse() },
    { ...d, rule: { ...d.rule, min_win_percent: 70 } },
  ])
    assert.throws(() => verifyAttribution(copy.chain, copy.bundle, copy.terms, changed));
  assert.throws(() => verifyAttribution(copy.chain, copy.bundle, terms, d));
  const t = evaluate({ ...copy, declaration: d }).report.tally;
  assert.equal(decision(t, 4, d), "Insufficient coverage");
  t.items.forEach((x) => (x.total = 3));
  assert.equal(decision(t, 4, d), "Inconclusive");
  t.systems[0].ci95[0] = 0.51;
  assert.equal(decision(t, 4, d), "model-a meets the rule");

  assert.throws(() => verifyAttribution(copy.chain, { ...copy.bundle, items: [] }, copy.terms, d));
});
