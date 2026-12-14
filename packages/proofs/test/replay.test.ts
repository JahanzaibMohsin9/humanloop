import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { changeVote, tallyPreferences, verifiedExport, verifyBundle, type AuditBundle, type OnChain } from "../src/index.js";

const { bundle, chain }: { bundle: AuditBundle; chain: OnChain } = JSON.parse(
  readFileSync(new URL("../test-vectors/campaign7.json", import.meta.url), "utf8"),
);
test("campaign 7 replay catches the tie without mutating the original", () => {
  assert.deepEqual(
    tallyPreferences(bundle, chain).systems.map((s) => s.wins),
    [5, 3],
  );
  const edited = changeVote(bundle, chain, "model-a");
  assert.equal(edited.report.ok, false);
  assert.match(edited.report.problems[0], /bad answer signature/);
  assert.deepEqual(
    edited.tally.systems.map((s) => s.wins),
    [4, 4],
  );
  assert.equal(verifyBundle(bundle, chain).ok, true);
  assert.equal(verifiedExport(bundle, chain).digest, "4cfab8645f2caf13603ad4e2f82485072e3d01579e4167f58db3d3fd73fc79a4");
});
test("the demo rejects mismatched sources and incomplete certificates", () => {
  assert.equal(verifyBundle({ ...bundle, contract: "foreign" }, chain).ok, false);
  assert.equal(verifyBundle({ ...bundle, gold: undefined }, chain).ok, false);
  assert.throws(() => verifiedExport(bundle, { ...chain, certificate: null }));
  const missing = structuredClone(chain);
  missing.certificate!.dataset_roots = [];
  missing.certificate!.dataset_root = null;
  assert.equal(verifyBundle(bundle, missing).ok, false);
});
