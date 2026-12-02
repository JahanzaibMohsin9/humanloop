import { test } from "node:test";
import assert from "node:assert/strict";
import { tallyPreferences, type AuditBundle, type ChainRound } from "../src/index.js";

const item = (n: number) => ({ prompt: `p${n}`, responses: [{ id: "model-a", text: "A" }, { id: "model-b", text: "B" }] });
const row = (task: string, chosen: string, extra: Partial<{ accepted: boolean; gold: boolean }> = {}) => ({
  task_id: task,
  answer: { chosen_id: chosen, displayed_order: ["model-a", "model-b"] },
  nonce: "0",
  sig: "",
  accepted: true,
  gold: false,
  ...extra,
});

const bundle: AuditBundle = {
  format: "humanloop/audit/v1",
  chain_id: "test",
  contract: "c",
  cid: 1,
  items: [
    { task_id: "01", item: item(1) },
    { task_id: "02", item: item(2) },
    { task_id: "03", item: item(3) },
    { task_id: "0g", item: item(9) },
  ],
  gold: null,
  batches: [
    { round: 1, index: 0, enrollment_id: 1, batch_seq: 1, rows: [row("01", "model-a"), row("02", "model-a"), row("03", "model-b"), row("0g", "model-b", { gold: true })] },
    { round: 1, index: 1, enrollment_id: 2, batch_seq: 1, rows: [row("01", "model-a"), row("02", "model-b"), row("03", "model-a", { accepted: false })] },
    // A rejected batch never counts.
    { round: 1, index: 2, enrollment_id: 3, batch_seq: 1, rows: [row("01", "model-b"), row("02", "model-b"), row("03", "model-b")] },
  ],
};
const batch = (status: ChainRound["batches"][number]["status"]) => ({ status }) as ChainRound["batches"][number];
const chain = { rounds: [{ round: 1, status: "finalized", batches: [batch("accepted"), batch("accepted"), batch("rejected")] }] as ChainRound[] };

test("tally counts only paid, non-gold rows", () => {
  const t = tallyPreferences(bundle, chain, { resamples: 500 });
  assert.equal(t.rows, 5);
  assert.deepEqual(
    t.items.map((i) => [i.task_id, i.votes, i.winner]),
    [
      ["01", { "model-a": 2, "model-b": 0 }, "model-a"],
      ["02", { "model-a": 1, "model-b": 1 }, null],
      ["03", { "model-a": 0, "model-b": 1 }, "model-b"],
    ],
  );
  assert.equal(t.first_shown_rate, 3 / 5);
});

test("systems: win rates with a bootstrap interval that contains the estimate, deterministic", () => {
  const t = tallyPreferences(bundle, chain, { resamples: 500 });
  assert.deepEqual(
    t.systems.map((s) => [s.id, s.wins, s.shown]),
    [
      ["model-a", 3, 5],
      ["model-b", 2, 5],
    ],
  );
  for (const s of t.systems) assert.ok(s.ci95[0] <= s.win_rate && s.win_rate <= s.ci95[1], `${s.id} ${s.ci95}`);
  assert.deepEqual(tallyPreferences(bundle, chain, { resamples: 500 }), t);
});

test("ids unique to one item give no system ranking", () => {
  const b: AuditBundle = {
    ...bundle,
    items: [{ task_id: "01", item: { prompt: "p", responses: [{ id: "a1", text: "x" }, { id: "b1", text: "y" }] } }],
    batches: [{ round: 1, index: 0, enrollment_id: 1, batch_seq: 1, rows: [row("01", "a1")] }],
  };
  const t = tallyPreferences(b, chain);
  assert.equal(t.systems.length, 0);
  assert.equal(t.items[0].winner, "a1");
});
