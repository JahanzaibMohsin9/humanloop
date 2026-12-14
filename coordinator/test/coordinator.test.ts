import { test } from "node:test";
import assert from "node:assert/strict";
import {
  AuditBundle, Declaration, inputDigest, marker, validateDeclaration,
  Ctx,
  SessionKey,
  answerDigest,
  answerHash,
  apiDigest,
  batchRoots,
  fromBase64,
  fromHex,
  newSessionKey,
  receiptHash,
  rowLeaf,
  signDigest,
  taskId,
  toBase64,
  toHex,
  tallyPreferences,
  verifyBundle,
} from "@humanloop/proofs";
import { openDb } from "../src/db.js";
import { buildServer } from "../src/server.js";
import { Coordinator } from "../src/service.js";
import { FakeChain } from "./fake-chain.js";

const REQUESTER = "me1" + "q".repeat(38);

type Item = { prompt: string; responses: { id: string; text: string }[] };

function item(i: number): Item {
  return {
    prompt: `Which reply answers question ${i} better?`,
    responses: [
      { id: `a${i}`, text: `A careful answer to ${i}` },
      { id: `b${i}`, text: `A sloppy answer to ${i}` },
    ],
  };
}

const spec = {
  requester: REQUESTER,
  title: "Helpfulness, test",
  instructions: "Pick the more helpful reply.",
  items: [1, 2, 3, 4].map(item),
  gold: [{ item: item(99), expected_id: "a99" }],
  terms_text: "Test terms: rows are public on-chain and attributable to your ME ID.",
  license_id: "CC-BY-4.0",
  assignee: "Test Lab",
  reward_per_task: "1000",
  answers_per_item: 2,
  max_tasks_per_worker: 10,
  min_kyc_level: 2,
  duration_seconds: 86_400,
  settlement_window: 300,
  resolve_timeout: 600,
  challenge_bond_bps: 1000,
  gold_every: 3,
};

async function setup(over: { timeFloorMs?: number } = {}) {
  const chain = new FakeChain();
  const svc = new Coordinator(openDb(":memory:"), chain, {
    publicUrl: "http://test",
    batchSize: 3,
    timeFloorMs: over.timeFloorMs ?? 0,
    assignmentTtlSeconds: 1800,
    nullifierSecret: "test secret",
    denom: "umec",
  });
  const app = await buildServer(svc);
  return { chain, svc, app };
}

type App = Awaited<ReturnType<typeof setup>>["app"];

class WorkerClient {
  key: SessionKey = newSessionKey();
  eid = 0;
  answers = new Map<string, { answer: unknown; nonce: string; sig: string }>();
  constructor(
    private app: App,
    private ctx: Ctx,
    public cid: number,
    public address: string,
  ) {}

  auth(method: string, path: string, key = this.key) {
    const ts = Math.floor(Date.now() / 1000);
    const sig = signDigest(key.privateKey, apiDigest(this.ctx, { method, path, cid: this.cid, enrollmentId: this.eid, ts }));
    return `${this.cid}.${this.eid}.${ts}.${toBase64(sig)}`;
  }

  async call(method: "GET" | "POST", path: string, payload?: unknown) {
    const res = await this.app.inject({ method, url: path, headers: { "x-hl-auth": this.auth(method, path) }, payload: payload as never });
    return { status: res.statusCode, body: res.json() };
  }

  /** Answers until the coordinator has nothing left; `pick` chooses a response. */
  async work(pick: (item: Item) => string) {
    for (let guard = 0; guard < 50; guard++) {
      const next = await this.call("GET", `/api/campaigns/${this.cid}/work/next`);
      assert.equal(next.status, 200, JSON.stringify(next.body));
      const n = next.body;
      if (n.kind === "done" || n.kind === "closed") return;
      if (n.kind === "receipt_needed") {
        await this.confirm(n.batch_seq);
        continue;
      }
      // The browser checks the task id against the item it was shown.
      assert.equal(toHex(taskId(n.item)), n.task_id);
      const answer = { chosen_id: pick(n.item), displayed_order: n.display_order };
      const nonce = `n${guard}-${this.eid}-abcdef`;
      const sig = toBase64(
        signDigest(this.key.privateKey, answerDigest(this.ctx, { cid: this.cid, enrollmentId: this.eid, taskId: fromHex(n.task_id), answerHash: answerHash(answer), nonce })),
      );
      this.answers.set(n.task_id, { answer, nonce, sig });
      const r = await this.call("POST", `/api/campaigns/${this.cid}/work/answer`, { task_id: n.task_id, answer, nonce, sig });
      assert.equal(r.status, 200, JSON.stringify(r.body));
    }
    throw new Error("worker loop did not finish");
  }

  /** Recomputes the batch root from rows it signed itself, then signs the receipt. */
  async confirm(seq: number) {
    const b = (await this.call("GET", `/api/campaigns/${this.cid}/work/batches/${seq}`)).body;
    for (const r of b.rows) assert.deepEqual(this.answers.get(r.task_id)?.answer, r.answer, "the coordinator changed my answer");
    const roots = batchRoots(
      b.rows.map((r: any) => ({
        taskId: fromHex(r.task_id),
        leaf: rowLeaf({ cid: this.cid, taskId: fromHex(r.task_id), answerHash: answerHash(r.answer), sessionPubkey: this.key.publicKey, sig: fromBase64(r.sig) }),
        accepted: true,
        gold: false,
      })),
    );
    assert.equal(toHex(roots.batchRoot), b.batch_root);
    const sig = signDigest(this.key.privateKey, receiptHash(this.ctx, { cid: this.cid, enrollmentId: this.eid, batchSeq: seq, batchRoot: roots.batchRoot, submittedCount: roots.submittedCount }));
    const r = await this.call("POST", `/api/campaigns/${this.cid}/work/batches/${seq}/receipt`, { sig: toBase64(sig) });
    assert.equal(r.status, 200, JSON.stringify(r.body));
  }
}

async function createCampaign(app: App, chain: FakeChain) {
  const draft = await app.inject({ method: "POST", url: "/api/drafts", payload: spec });
  assert.equal(draft.statusCode, 200, draft.body);
  const d = draft.json();
  assert.equal(d.max_tasks, 12);
  assert.equal(d.funds[0].amount, String(12 * 1000 * 1.05));
  const hash = chain.createCampaign(REQUESTER, d.msg);
  const reg = await app.inject({ method: "POST", url: `/api/drafts/${d.draft_id}/register`, payload: { tx_hash: hash } });
  assert.equal(reg.statusCode, 200, reg.body);
  return { cid: reg.json().cid as number, token: d.requester_token as string };
}

test("only the requester can reveal a matching declaration once, after closure", async () => {
  const { chain, app } = await setup();
  const items = spec.items.map((x) => ({
    ...x,
    responses: x.responses.map((r, i) => ({ ...r, id: i ? "model-b" : "model-a" })),
  }));
  const declaration: Declaration = {
    format: "humanloop/evaluation/v1",
    inputs: inputDigest(items),
    salt: "f".repeat(64),
    date: "2026-12-12",
    criteria: "Accuracy",
    rule: { min_win_percent: 55, votes_per_item: 3 },
    systems: ["model-a", "model-b"].map((id, i) => ({
      id,
      name: "Assistant " + i,
      version: "1",
      settings: "temperature 0",
      prompt_sha256: "3".repeat(64),
    })),
  };
  const payload = {
    ...spec,
    items,
    answers_per_item: 3,
    terms_text: spec.terms_text + "\n" + marker + validateDeclaration(declaration),
  };
  const d = (await app.inject({ method: "POST", url: "/api/drafts", payload })).json();
  const hash = chain.createCampaign(REQUESTER, d.msg);
  const reg = await app.inject({ method: "POST", url: "/api/drafts/" + d.draft_id + "/register", payload: { tx_hash: hash } });
  const cid = reg.json().cid;
  const url = "/api/campaigns/" + cid + "/evaluation";
  const headers = { "x-hl-requester": d.requester_token };
  const publish = async (data: Declaration, auth: boolean = true) =>
    (await app.inject({ method: "POST", url, headers: auth ? headers : {}, payload: { declaration: data, decision: "Wait" } }))
      .statusCode;
  assert.equal(await publish(declaration, false), 403);
  assert.equal(await publish(declaration), 409);
  assert.equal((await app.inject({ method: "GET", url })).json().publication, null);
  chain.close(cid, (await app.inject({ method: "GET", url: "/api/campaigns/" + cid + "/close-msg", headers })).json());
  assert.equal(await publish({ ...declaration, criteria: "Style" }), 400);
  assert.equal(await publish(declaration), 200);
  assert.equal(await publish(declaration), 400);
  assert.deepEqual((await app.inject({ method: "GET", url })).json().publication, { declaration, decision: "Wait" });
  await app.close();
});

test("end to end: draft → enroll → answers → receipts → rounds → close → verified bundle", async () => {
  const { chain, svc, app } = await setup();
  const { cid, token } = await createCampaign(app, chain);
  const ctx = chain.ctx;

  const workers = ["me1workera", "me1workerb"].map((addr, i) => {
    chain.dids.set(addr, { did: `2611100000${i}`, level: 2 });
    const w = new WorkerClient(app, ctx, cid, addr);
    w.eid = chain.enroll(cid, addr, w.key.publicKey);
    return w;
  });
  // Worker A answers well; worker B always picks the second response (fails gold).
  await workers[0].work((it) => it.responses[0].id);
  await workers[1].work((it) => it.responses[1].id);

  const me = (await workers[1].call("GET", `/api/campaigns/${cid}/work/me`)).body;
  assert.equal(me.answered, 5);
  assert.deepEqual(me.batches.flatMap((b: any) => b.rejected.map((r: any) => r.reason)), ["quality_check_failed"]);

  const log1 = await svc.tick();
  assert.match(log1.join("\n"), /proposed round 1 with 4 batches/);
  chain.time += 299;
  assert.deepEqual(await svc.tick(), []);
  chain.time += 1;
  assert.match((await svc.tick()).join("\n"), /finalized round 1/);

  // Only the requester sees the review and the close message.
  assert.equal((await app.inject({ method: "GET", url: `/api/campaigns/${cid}/review` })).statusCode, 403);
  const review = await app.inject({ method: "GET", url: `/api/campaigns/${cid}/review`, headers: { "x-hl-requester": token } });
  assert.equal(review.json().length, 4);
  assert.ok(review.json().every((b: any) => b.status === "accepted"));
  // Exports wait for the close.
  assert.equal((await app.inject({ method: "GET", url: `/api/campaigns/${cid}/audit.json` })).statusCode, 409);

  const close = await app.inject({ method: "GET", url: `/api/campaigns/${cid}/close-msg`, headers: { "x-hl-requester": token } });
  chain.close(cid, close.json());

  const bundle = (await app.inject({ method: "GET", url: `/api/campaigns/${cid}/audit.json` })).json() as AuditBundle;
  const onchain = (await app.inject({ method: "GET", url: `/api/campaigns/${cid}/onchain` })).json();
  const report = verifyBundle(bundle, onchain);
  assert.deepEqual(report.problems, []);
  assert.equal(report.labels, 8);
  assert.equal(report.humans, 2);
  assert.equal(onchain.certificate.rows_rejected, 1);

  const jsonl = (await app.inject({ method: "GET", url: `/api/campaigns/${cid}/export.jsonl` })).body.trim().split("\n").map((l) => JSON.parse(l));
  assert.equal(jsonl.length, 8);
  assert.equal(new Set(jsonl.map((r) => r.annotator)).size, 2);
  assert.ok(jsonl.every((r) => typeof r.chosen === "string" && typeof r.rejected === "string"));

  // The dataset card carries the contract's numbers and points at the export.
  const card = await app.inject({ method: "GET", url: `/api/campaigns/${cid}/README.md` });
  assert.equal(card.statusCode, 200);
  assert.match(card.body, /^---\npretty_name: /);
  assert.match(card.body, /data_files: export\.jsonl/);
  assert.match(card.body, /\| Unique verified humans \(ME IDs\) \| 2 \|/);
  assert.match(card.body, /export\.jsonl` \(8 rows\)/);

  // The browser's recomputed results count the same paid rows.
  const tally = tallyPreferences(bundle, onchain);
  assert.equal(tally.rows, 8);

  // Tampering with the published bundle is caught.
  (bundle.batches[0].rows[0].answer as { chosen_id: string }).chosen_id = "zzz";
  assert.ok(!verifyBundle(bundle, onchain).ok);
});

test("worker requests and answers must be signed by the enrolled session key", async () => {
  const { chain, app } = await setup();
  const { cid } = await createCampaign(app, chain);
  chain.dids.set("me1w", { did: "1", level: 2 });
  const w = new WorkerClient(app, chain.ctx, cid, "me1w");
  w.eid = chain.enroll(cid, "me1w", w.key.publicKey);

  const path = `/api/campaigns/${cid}/work/next`;
  const forged = await app.inject({ method: "GET", url: path, headers: { "x-hl-auth": w.auth("GET", path, newSessionKey()) } });
  assert.equal(forged.statusCode, 401);
  assert.equal((await app.inject({ method: "GET", url: path })).statusCode, 401);
  const wrongPath = await app.inject({ method: "GET", url: path, headers: { "x-hl-auth": w.auth("GET", `/api/campaigns/${cid}/work/me`) } });
  assert.equal(wrongPath.statusCode, 401);

  const n = (await w.call("GET", path)).body;
  assert.equal(n.kind, "task");
  const answer = { chosen_id: n.display_order[0], displayed_order: n.display_order };
  const otherKey = newSessionKey();
  const sig = toBase64(signDigest(otherKey.privateKey, answerDigest(chain.ctx, { cid, enrollmentId: w.eid, taskId: fromHex(n.task_id), answerHash: answerHash(answer), nonce: "nonce-123" })));
  const r = await w.call("POST", `/api/campaigns/${cid}/work/answer`, { task_id: n.task_id, answer, nonce: "nonce-123", sig });
  assert.equal(r.status, 400);
  assert.equal(r.body.error, "bad_signature");

  // The displayed order is part of what is signed and must be what was shown.
  const reordered = { chosen_id: n.display_order[0], displayed_order: n.display_order.slice().reverse() };
  const sig2 = toBase64(signDigest(w.key.privateKey, answerDigest(chain.ctx, { cid, enrollmentId: w.eid, taskId: fromHex(n.task_id), answerHash: answerHash(reordered), nonce: "nonce-123" })));
  const r2 = await w.call("POST", `/api/campaigns/${cid}/work/answer`, { task_id: n.task_id, answer: reordered, nonce: "nonce-123", sig: sig2 });
  assert.equal(r2.body.error, "bad_answer");
});

test("too-fast answers are rejected with a visible reason", async () => {
  const { chain, app } = await setup({ timeFloorMs: 60_000 });
  const { cid } = await createCampaign(app, chain);
  chain.dids.set("me1w", { did: "1", level: 2 });
  const w = new WorkerClient(app, chain.ctx, cid, "me1w");
  w.eid = chain.enroll(cid, "me1w", w.key.publicKey);
  await w.work((it) => it.responses[0].id);
  const me = (await w.call("GET", `/api/campaigns/${cid}/work/me`)).body;
  assert.ok(me.batches.every((b: any) => b.accepted === 0));
  assert.ok(me.batches.flatMap((b: any) => b.rejected).every((r: any) => r.reason === "too_fast"));
});

test("drafts are validated", async () => {
  const { app } = await setup();
  const bad = async (patch: object) => (await app.inject({ method: "POST", url: "/api/drafts", payload: { ...spec, ...patch } })).json().error;
  assert.equal(await bad({ requester: "cosmos1abc" }), "bad_spec");
  assert.equal(await bad({ arbiter: "unknown" }), "bad_spec");
  const config = (await app.inject({ method: "GET", url: "/api/arbiters" })).json();
  const chosen = (await app.inject({ method: "POST", url: "/api/drafts", payload: { ...spec, arbiter: config.arbiters[0] } })).json();
  assert.equal(chosen.msg.create_campaign.campaign.arbiter, "me1arbiter");
  assert.equal(await bad({ items: [] }), "bad_spec");
  assert.equal(await bad({ items: [{ prompt: "x", responses: [{ id: "a", text: "only one" }] }] }), "bad_item");
  assert.equal(await bad({ gold: [{ item: item(5), expected_id: "nope" }] }), "bad_spec");
  assert.equal(await bad({ reward_per_task: "-1" }), "bad_spec");
  assert.equal(await bad({ challenge_bond_bps: 0 }), "bad_spec");
  assert.equal(await bad({ items: [item(1), item(1)] }), "bad_spec");
});

test("hidden gold: one per block at a per-worker secret position, never revealed before the close", async () => {
  const { chain, app } = await setup();
  const goldSpec = {
    ...spec,
    items: [1, 2, 3, 4, 5, 6].map(item),
    gold: [91, 92, 93].map((i) => ({ item: item(i), expected_id: `a${i}` })),
    answers_per_item: 6,
    max_tasks_per_worker: 9,
    gold_every: 3,
  };
  const draft = (await app.inject({ method: "POST", url: "/api/drafts", payload: goldSpec })).json();
  const hash = chain.createCampaign(REQUESTER, draft.msg);
  const cid = (await app.inject({ method: "POST", url: `/api/drafts/${draft.draft_id}/register`, payload: { tx_hash: hash } })).json().cid as number;

  const patterns = new Set<string>();
  for (let k = 0; k < 6; k++) {
    const addr = `me1gold${k}`;
    chain.dids.set(addr, { did: `26119000${k}`, level: 2 });
    const w = new WorkerClient(app, chain.ctx, cid, addr);
    w.eid = chain.enroll(cid, addr, w.key.publicKey);
    const served: boolean[] = [];
    // Always picks the wrong reply, so every gold task is missed.
    await w.work((it) => {
      served.push(/question 9\d/.test(it.prompt));
      return it.responses[1].id;
    });
    assert.equal(served.length, 9);
    for (let b = 0; b < 3; b++) assert.equal(served.slice(b * 3, b * 3 + 3).filter(Boolean).length, 1, `block ${b}: ${served}`);
    patterns.add(served.map((g) => (g ? "G" : ".")).join(""));
    const me = (await w.call("GET", `/api/campaigns/${cid}/work/me`)).body;
    const gold = me.batches.flatMap((b: any) => b.rejected).filter((r: any) => r.reason === "quality_check_failed");
    assert.ok(gold.length >= 1);
    assert.ok(gold.every((r: any) => r.task_id === null), "gold task ids stay hidden while the campaign is open");
  }
  assert.ok(patterns.size > 1, "gold positions differ between workers");
});

test("a round that reached the chain but not the database is adopted, not proposed twice", async () => {
  const { chain, svc, app } = await setup();
  const { cid, token } = await createCampaign(app, chain);
  chain.dids.set("me1w", { did: "1", level: 2 });
  const w = new WorkerClient(app, chain.ctx, cid, "me1w");
  w.eid = chain.enroll(cid, "me1w", w.key.publicKey);
  await w.work((it) => it.responses[0].id);

  // The propose tx lands, but the coordinator only sees an error (e.g. a broadcast timeout).
  const real = chain.proposeRound.bind(chain);
  chain.proposeRound = async (c, b) => {
    await real(c, b);
    throw new Error("timed out waiting for the tx");
  };
  assert.match((await svc.tick()).join("\n"), /timed out/);
  chain.proposeRound = real;

  const log = (await svc.tick()).join("\n");
  assert.match(log, /adopted round 1 from the chain/);
  assert.doesNotMatch(log, /proposed round/);
  chain.time += 300;
  assert.match((await svc.tick()).join("\n"), /finalized round 1/);

  const close = await app.inject({ method: "GET", url: `/api/campaigns/${cid}/close-msg`, headers: { "x-hl-requester": token } });
  chain.close(cid, close.json());
  const bundle = (await app.inject({ method: "GET", url: `/api/campaigns/${cid}/audit.json` })).json() as AuditBundle;
  const onchain = (await app.inject({ method: "GET", url: `/api/campaigns/${cid}/onchain` })).json();
  assert.deepEqual(verifyBundle(bundle, onchain).problems, []);
});

test("clients are rate limited per IP", async () => {
  const chain = new FakeChain();
  const svc = new Coordinator(openDb(":memory:"), chain, {
    publicUrl: "http://test",
    batchSize: 3,
    timeFloorMs: 0,
    assignmentTtlSeconds: 1800,
    nullifierSecret: "test secret",
    denom: "umec",
  });
  const app = await buildServer(svc, { limits: { api: { max: 3, windowMs: 60_000 }, drafts: { max: 1, windowMs: 60_000 } } });
  for (let i = 0; i < 3; i++) assert.equal((await app.inject({ method: "GET", url: "/api/info" })).statusCode, 200);
  const limited = await app.inject({ method: "GET", url: "/api/info" });
  assert.equal(limited.statusCode, 429);
  assert.ok(Number(limited.headers["retry-after"]) > 0);
  // Another client is unaffected; drafts have their own tighter budget.
  assert.equal((await app.inject({ method: "GET", url: "/api/info", remoteAddress: "10.0.0.2" })).statusCode, 200);
  assert.equal((await app.inject({ method: "POST", url: "/api/drafts", payload: spec, remoteAddress: "10.0.0.3" })).statusCode, 200);
  assert.equal((await app.inject({ method: "POST", url: "/api/drafts", payload: spec, remoteAddress: "10.0.0.3" })).statusCode, 429);
});

test("disputes endpoint returns only disputed batches and masks gold while campaign is open", async () => {
  const { chain, svc, app } = await setup();
  const { cid } = await createCampaign(app, chain);
  chain.dids.set("me1w1", { did: "1", level: 2 });
  chain.dids.set("me1w2", { did: "2", level: 2 });
  const w1 = new WorkerClient(app, chain.ctx, cid, "me1w1");
  w1.eid = chain.enroll(cid, "me1w1", w1.key.publicKey);
  await w1.work((it) => it.responses[0].id);

  const w2 = new WorkerClient(app, chain.ctx, cid, "me1w2");
  w2.eid = chain.enroll(cid, "me1w2", w2.key.publicKey);
  await w2.work((it) => it.responses[0].id);

  await svc.tick();
  chain.dispute(cid, 1, 0, [0], "suspicious copy-paste");

  const camp = (await app.inject({ method: "GET", url: `/api/campaigns/${cid}` })).json();
  assert.equal(camp.arbiter, "me1arbiter");
  assert.ok(camp.resolve_timeout > 0);
  assert.ok(camp.grace > 0);

  const disputes = (await app.inject({ method: "GET", url: `/api/campaigns/${cid}/disputes` })).json() as any[];
  assert.equal(disputes.length, 1);
  assert.equal(disputes[0].status, "disputed");
  assert.equal(disputes[0].challenge.reason, "suspicious copy-paste");
  assert.equal(disputes[0].signals.gold_hit_rate, null);
  assert.ok(disputes[0].rows.every((r: any) => r.gold === false));
  assert.equal((await app.inject({ method: "GET", url: "/api/campaigns/999/disputes" })).statusCode, 404);
});

test("hidden campaigns are unlisted from /api/campaigns but still reachable by id", async () => {
  const { chain, svc, app } = await setup();
  const c1 = await createCampaign(app, chain);
  const c2 = await createCampaign(app, chain);
  assert.deepEqual(
    (await app.inject({ method: "GET", url: "/api/campaigns" })).json().map((c: any) => c.cid),
    [c2.cid, c1.cid],
  );
  svc.db.prepare("UPDATE campaigns SET hidden = 1 WHERE cid = ?").run(c1.cid);
  assert.deepEqual(
    (await app.inject({ method: "GET", url: "/api/campaigns" })).json().map((c: any) => c.cid),
    [c2.cid],
  );
  assert.equal((await app.inject({ method: "GET", url: `/api/campaigns/${c1.cid}` })).statusCode, 200);
});
