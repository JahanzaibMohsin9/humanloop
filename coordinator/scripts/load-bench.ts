// Full-stack concurrency & load benchmark for the real HumanLoop Coordinator
// (Fastify HTTP + SQLite + X-HL-Auth secp256k1 verification + Merkle batch sealing
//  + round finalization + full independent verifyBundle check).
// Run: node --import tsx coordinator/scripts/load-bench.ts
import { performance } from "node:perf_hooks";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import {
  AuditBundle,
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
  verifyBundle,
} from "@humanloop/proofs";
import { openDb } from "../src/db.js";
import { buildServer } from "../src/server.js";
import { Coordinator } from "../src/service.js";
import { FakeChain } from "../test/fake-chain.js";

const CAMPAIGNS = Number(process.env.BENCH_CAMPAIGNS ?? 5);
const WORKERS_PER_CAMPAIGN = Number(process.env.BENCH_WORKERS ?? 10);
const ITEMS_PER_CAMPAIGN = Number(process.env.BENCH_ITEMS ?? 20);
const ANSWERS_PER_ITEM = Number(process.env.BENCH_ANSWERS_PER_ITEM ?? 5);

const REQUESTER = "me1" + "q".repeat(38);
const dir = mkdtempSync(path.join(tmpdir(), "hl-load-bench-"));
const dbPath = path.join(dir, "bench.sqlite");

const latencies: number[] = [];

function pct(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return Number(sorted[idx].toFixed(2));
}

try {
  const chain = new FakeChain();
  const db = openDb(dbPath);
  const svc = new Coordinator(db, chain, {
    publicUrl: "http://bench.local",
    batchSize: 5,
    timeFloorMs: 0,
    assignmentTtlSeconds: 1800,
    nullifierSecret: "bench-secret",
    denom: "umec",
  });
  const app = await buildServer(svc);
  const ctx: Ctx = chain.ctx;

  const tStart = performance.now();

  // 1. Create concurrent campaigns on disk-backed SQLite + FakeChain
  const campaigns: Array<{ cid: number; token: string }> = [];
  for (let c = 0; c < CAMPAIGNS; c++) {
    const items = Array.from({ length: ITEMS_PER_CAMPAIGN }, (_, i) => ({
      prompt: `Campaign ${c + 1} prompt ${i + 1}: evaluate clarity and factual accuracy.`,
      responses: [
        { id: `a_${c}_${i}`, text: `Detailed, accurate response A for ${c + 1}.${i + 1}` },
        { id: `b_${c}_${i}`, text: `Brief, imprecise response B for ${c + 1}.${i + 1}` },
      ],
    }));
    const gold = [
      {
        item: {
          prompt: `Campaign ${c + 1} gold check`,
          responses: [
            { id: `ga_${c}`, text: "Correct gold answer" },
            { id: `gb_${c}`, text: "Incorrect gold answer" },
          ],
        },
        expected_id: `ga_${c}`,
      },
    ];
    const draft = await app.inject({
      method: "POST",
      url: "/api/drafts",
      payload: {
        requester: REQUESTER,
        title: `Load Benchmark Campaign #${c + 1}`,
        instructions: "Choose the better response.",
        items,
        gold,
        terms_text: "Load benchmark terms: all signed rows are public and attributable to your ME ID.",
        license_id: "CC-BY-4.0",
        assignee: "Benchmark Lab",
        reward_per_task: "1000",
        answers_per_item: ANSWERS_PER_ITEM,
        max_tasks_per_worker: ITEMS_PER_CAMPAIGN + 2,
        min_kyc_level: 2,
        duration_seconds: 86_400,
        settlement_window: 300,
        resolve_timeout: 600,
        challenge_bond_bps: 1000,
        gold_every: 10,
      },
    });
    assert.equal(draft.statusCode, 200, draft.body);
    const d = draft.json();
    const txHash = chain.createCampaign(REQUESTER, d.msg);
    const reg = await app.inject({
      method: "POST",
      url: `/api/drafts/${d.draft_id}/register`,
      payload: { tx_hash: txHash },
    });
    assert.equal(reg.statusCode, 200, reg.body);
    campaigns.push({ cid: reg.json().cid as number, token: d.requester_token as string });
  }

  // 2. Enroll all workers across all campaigns concurrently
  let totalAnswers = 0;
  let totalBatches = 0;

  async function runWorker(cid: number, workerIdx: number) {
    const key: SessionKey = newSessionKey();
    const did = `did:me:bench-${cid}-${workerIdx}`;
    const addr = `me1worker${String(cid).padStart(2, "0")}${String(workerIdx).padStart(4, "0")}${"x".repeat(23)}`;
    chain.dids.set(addr, { did, level: 2 });
    const eid = chain.enroll(cid, addr, key.publicKey);
    const answers = new Map<string, { answer: unknown }>();

    const auth = (method: string, urlPath: string) => {
      const ts = Math.floor(Date.now() / 1000);
      const sig = signDigest(
        key.privateKey,
        apiDigest(ctx, { method, path: urlPath, cid, enrollmentId: eid, ts }),
      );
      return `${cid}.${eid}.${ts}.${toBase64(sig)}`;
    };

    const call = async (method: "GET" | "POST", urlPath: string, payload?: unknown) => {
      const t0 = performance.now();
      const res = await app.inject({
        method,
        url: urlPath,
        remoteAddress: `10.0.${cid}.${workerIdx + 1}`,
        headers: { "x-hl-auth": auth(method, urlPath) },
        payload: payload as never,
      });
      latencies.push(performance.now() - t0);
      return { status: res.statusCode, body: res.json() };
    };

    for (let step = 0; step < ITEMS_PER_CAMPAIGN + 10; step++) {
      const next = await call("GET", `/api/campaigns/${cid}/work/next`);
      assert.equal(next.status, 200, JSON.stringify(next.body));
      const n = next.body;
      if (n.kind === "done" || n.kind === "closed") break;
      if (n.kind === "receipt_needed") {
        const b = (await call("GET", `/api/campaigns/${cid}/work/batches/${n.batch_seq}`)).body;
        const roots = batchRoots(
          b.rows.map((r: any) => ({
            taskId: fromHex(r.task_id),
            leaf: rowLeaf({
              cid,
              taskId: fromHex(r.task_id),
              answerHash: answerHash(r.answer),
              sessionPubkey: key.publicKey,
              sig: fromBase64(r.sig),
            }),
            accepted: true,
            gold: false,
          })),
        );
        assert.equal(toHex(roots.batchRoot), b.batch_root);
        const rsig = signDigest(
          key.privateKey,
          receiptHash(ctx, {
            cid,
            enrollmentId: eid,
            batchSeq: n.batch_seq,
            batchRoot: roots.batchRoot,
            submittedCount: roots.submittedCount,
          }),
        );
        const recRes = await call("POST", `/api/campaigns/${cid}/work/batches/${n.batch_seq}/receipt`, {
          sig: toBase64(rsig),
        });
        assert.equal(recRes.status, 200, JSON.stringify(recRes.body));
        totalBatches++;
        continue;
      }
      assert.equal(toHex(taskId(n.item)), n.task_id);
      const chosen_id = n.item.responses[0].id;
      const answer = { chosen_id, displayed_order: n.display_order };
      const nonce = `bench-${cid}-${eid}-${step}-nonce`;
      const sig = toBase64(
        signDigest(
          key.privateKey,
          answerDigest(ctx, {
            cid,
            enrollmentId: eid,
            taskId: fromHex(n.task_id),
            answerHash: answerHash(answer),
            nonce,
          }),
        ),
      );
      answers.set(n.task_id, { answer });
      const ans = await call("POST", `/api/campaigns/${cid}/work/answer`, {
        task_id: n.task_id,
        answer,
        nonce,
        sig,
      });
      assert.equal(ans.status, 200, JSON.stringify(ans.body));
      totalAnswers++;
    }
  }

  const workerJobs: Promise<void>[] = [];
  for (const c of campaigns) {
    for (let w = 0; w < WORKERS_PER_CAMPAIGN; w++) {
      workerJobs.push(runWorker(c.cid, w));
    }
  }
  await Promise.all(workerJobs);

  // 3. Propose rounds, finalize, close & independently verify every campaign bundle
  let totalVerifiedChecks = 0;
  let totalPaidLabels = 0;
  for (let pass = 0; pass < 4; pass++) {
    await svc.tick();
    chain.time += 305;
    await svc.tick();
  }
  for (const c of campaigns) {
    const closeRes = await app.inject({
      method: "GET",
      url: `/api/campaigns/${c.cid}/close-msg`,
      headers: { "x-hl-requester": c.token },
    });
    assert.equal(closeRes.statusCode, 200, closeRes.body);
    chain.close(c.cid, closeRes.json());

    const bundleRes = await app.inject({ method: "GET", url: `/api/campaigns/${c.cid}/audit.json` });
    assert.equal(bundleRes.statusCode, 200, bundleRes.body);
    const bundle = bundleRes.json() as AuditBundle;
    const onchainRes = await app.inject({ method: "GET", url: `/api/campaigns/${c.cid}/onchain` });
    assert.equal(onchainRes.statusCode, 200, onchainRes.body);
    const onchain = onchainRes.json();
    const report = verifyBundle(bundle, onchain);
    assert.equal(report.ok, true, JSON.stringify(report.problems));
    totalVerifiedChecks += report.checks.length;
    totalPaidLabels += report.labels;
  }

  const elapsedMs = performance.now() - tStart;
  latencies.sort((a, b) => a - b);

  const summary = {
    concurrent_campaigns: CAMPAIGNS,
    concurrent_workers: CAMPAIGNS * WORKERS_PER_CAMPAIGN,
    total_signed_answers: totalAnswers,
    total_merkle_batches: totalBatches,
    total_paid_labels: totalPaidLabels,
    total_http_requests: latencies.length,
    elapsed_ms: Number(elapsedMs.toFixed(1)),
    answers_per_sec: Number((totalAnswers / (elapsedMs / 1000)).toFixed(1)),
    http_latency_ms: {
      p50: pct(latencies, 50),
      p95: pct(latencies, 95),
      p99: pct(latencies, 99),
      max: pct(latencies, 100),
    },
    independent_verify_checks_passed: totalVerifiedChecks,
  };
  console.log(JSON.stringify(summary, null, 2));
  await app.close();
  db.close();
} finally {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    /* ignore Windows temp cleanup lock */
  }
}
