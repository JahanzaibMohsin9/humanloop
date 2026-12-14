import { verifiedExport, matchesExport } from "../src/export.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  AuditBundle,
  ChainRound,
  Ctx,
  GoldFile,
  OnChain,
  acceptedRoot,
  answerDigest,
  answerHash,
  batchRoots,
  datasetRoot,
  enrollPayload,
  fromBase64,
  fromHex,
  goldCommitment,
  goldFileHash,
  isLowS,
  itemRoot,
  jcs,
  merkleProof,
  merkleRoot,
  newSessionKey,
  receiptHash,
  rowLeaf,
  sha256,
  signDigest,
  taskId,
  toBase64,
  toHex,
  toHighS,
  u64,
  utf8,
  verifyBundle,
  verifyDigest,
  verifyMerkleProof,
} from "../src/index.js";

const ctx: Ctx = { chainId: "mechain_400-1", contract: "me1contract" };

test("JCS sorts keys, drops whitespace and formats numbers like ECMAScript", () => {
  assert.equal(jcs({ b: 1, a: [true, null, "x"], c: { z: 1e21, y: 0.1, x: -0 } }), '{"a":[true,null,"x"],"b":1,"c":{"x":0,"y":0.1,"z":1e+21}}');
  assert.equal(jcs("a\"b\\c\n\u0001é"), '"a\\"b\\\\c\\n\\u0001é"');
  assert.equal(jcs({ "é": 1, e: 2, "€": 3 }), '{"e":2,"é":1,"€":3}');
  assert.throws(() => jcs({ a: NaN }));
});

test("base64 and hex round-trip, including padding", () => {
  for (let n = 0; n < 40; n++) {
    const b = sha256(String(n)).slice(0, n % 33);
    assert.deepEqual(fromBase64(toBase64(b)), b);
    assert.equal(toBase64(b), Buffer.from(b).toString("base64"));
    assert.deepEqual(fromHex(toHex(b)), b);
  }
});

test("u64 is big-endian", () => {
  assert.equal(toHex(u64(258)), "0000000000000102");
  assert.throws(() => u64(-1));
});

test("enroll payload matches the contract's shape", () => {
  const p = enrollPayload(ctx, { cid: 7, sessionPubkey: new Uint8Array(33).fill(2), termsHash: new Uint8Array(32).fill(0xab), nonce: "nonce-123", expiry: 1_800_000_000 });
  assert.equal(
    p,
    `{"chain_id":"mechain_400-1","cid":7,"contract":"me1contract","domain":"humanloop/enroll/v1","expiry":1800000000,"nonce":"nonce-123","session_pubkey":"${Buffer.alloc(33, 2).toString("base64")}","terms_hash":"${"ab".repeat(32)}"}`,
  );
});

test("Merkle root promotes an odd node and proofs verify for every leaf", () => {
  for (let n = 1; n <= 17; n++) {
    const leaves = Array.from({ length: n }, (_, i) => sha256(`l${i}`));
    const root = merkleRoot(leaves)!;
    for (let i = 0; i < n; i++) {
      assert.ok(verifyMerkleProof(leaves[i], merkleProof(leaves, i), root), `n=${n} i=${i}`);
      assert.ok(!verifyMerkleProof(sha256("other"), merkleProof(leaves, i), root));
    }
  }
  assert.equal(merkleRoot([]), null);
  const [a, b, c] = ["a", "b", "c"].map((s) => sha256(s));
  assert.deepEqual(merkleRoot([a]), a);
  const ab = sha256(new Uint8Array([1, ...a, ...b]));
  assert.deepEqual(merkleRoot([a, b, c]), sha256(new Uint8Array([1, ...ab, ...c])));
});

test("session signatures are low-S; the high-S twin is rejected", () => {
  const k = newSessionKey();
  for (let i = 0; i < 20; i++) {
    const d = sha256(`m${i}`);
    const sig = signDigest(k.privateKey, d);
    assert.ok(isLowS(sig));
    assert.ok(verifyDigest(k.publicKey, d, sig));
    assert.ok(!isLowS(toHighS(sig)));
    assert.ok(!verifyDigest(k.publicKey, d, toHighS(sig)));
    assert.ok(!verifyDigest(k.publicKey, sha256("other"), sig));
  }
});

test("batch roots: sorted by task id, accepted subtree is zero when nothing is accepted", () => {
  const rows = [3, 1, 2].map((n) => ({ taskId: sha256(`t${n}`), leaf: sha256(`leaf${n}`), accepted: false, gold: false }));
  const r = batchRoots(rows);
  assert.equal(r.acceptedCount, 0);
  assert.deepEqual(r.acceptedSubtree, new Uint8Array(32));
  assert.deepEqual(r.acceptedRoot, acceptedRoot(0, new Uint8Array(32)));
  assert.deepEqual(batchRoots(rows.slice().reverse()).batchRoot, r.batchRoot);
  assert.throws(() => batchRoots([...rows, rows[0]]), /duplicate/);
});

// ── End-to-end: build a campaign the way the coordinator and contract do, ────
// ── publish the bundle, and verify it; then tamper with it.              ────

function scenario() {
  const cid = 4;
  const items = Array.from({ length: 6 }, (_, i) => ({
    prompt: `Question ${i}`,
    responses: [
      { id: `r${i}a`, text: `Answer A ${i}` },
      { id: `r${i}b`, text: `Answer B ${i}` },
    ],
  }));
  const ids = items.map((it) => toHex(taskId(it)));
  const goldFile: GoldFile = { items: [{ task_id: ids[5], expected: { chosen_id: "r5a" } }] };
  const salt = sha256("salt").slice(0, 16);
  const workers = [newSessionKey(), newSessionKey()];

  const bundleBatches: AuditBundle["batches"] = [];
  const round: ChainRound = { round: 1, status: "finalized", batches: [], round_root: null };
  workers.forEach((k, w) => {
    const eid = w + 1;
    const rows = ids.map((tid, i) => {
      const answer = { chosen_id: `r${i}${w === 0 ? "a" : "b"}`, displayed_order: [`r${i}b`, `r${i}a`] };
      const nonce = `n-${eid}-${i}-xxxx`;
      const sig = signDigest(k.privateKey, answerDigest(ctx, { cid, enrollmentId: eid, taskId: fromHex(tid), answerHash: answerHash(answer), nonce }));
      // Worker 2 gets the gold item wrong: QA rejects that row.
      const accepted = !(w === 1 && i === 5);
      return { task_id: tid, answer, nonce, sig: toBase64(sig), accepted, gold: i === 5 };
    });
    const roots = batchRoots(
      rows.map((r) => ({
        taskId: fromHex(r.task_id),
        leaf: rowLeaf({ cid, taskId: fromHex(r.task_id), answerHash: answerHash(r.answer), sessionPubkey: k.publicKey, sig: fromBase64(r.sig) }),
        accepted: r.accepted,
        gold: r.gold,
      })),
    );
    const receipt = signDigest(k.privateKey, receiptHash(ctx, { cid, enrollmentId: eid, batchSeq: 0, batchRoot: roots.batchRoot, submittedCount: roots.submittedCount }));
    round.batches.push({
      enrollment_id: eid,
      batch_seq: 0,
      batch_root: toHex(roots.batchRoot),
      submitted_count: roots.submittedCount,
      accepted_count: roots.acceptedCount,
      gold_count: roots.goldCount,
      accepted_subtree: toHex(roots.acceptedSubtree),
      accepted_root: toHex(roots.acceptedRoot),
      receipt_sig: toBase64(receipt),
      value: "0",
      status: "accepted",
    });
    bundleBatches.push({ round: 1, index: w, enrollment_id: eid, batch_seq: 0, rows });
  });
  const rr = merkleRoot(round.batches.map((b) => fromHex(b.accepted_root)))!;
  round.round_root = toHex(rr);
  const datasetRoots = [toHex(rr)];
  const fh = goldFileHash(goldFile);
  const chain: OnChain = {
    campaign: { id: cid, item_root: toHex(itemRoot(ids.map(fromHex))), gold_commitment: toHex(goldCommitment(salt, fh)), dataset_roots: datasetRoots, min_kyc_level: 2 },
    rounds: [round],
    enrollments: workers.map((k, w) => ({ enrollment_id: w + 1, did: `did${w}`, address: `me1w${w}`, session_pubkey: toBase64(k.publicKey) })),
    certificate: {
      cid,
      dataset_root: toHex(datasetRoot(datasetRoots.map(fromHex))!),
      dataset_roots: datasetRoots,
      item_root: toHex(itemRoot(ids.map(fromHex))),
      n_labels: 10,
      n_unique_humans: 2,
      max_labels_per_human: 5,
      rows_settled: 12,
      rows_rejected: 1,
      gold_credited: 1,
      gold_revealed: true,
      gold_file_hash: toHex(fh),
    },
  };
  const bundle: AuditBundle = {
    format: "humanloop/audit/v1",
    chain_id: ctx.chainId,
    contract: ctx.contract,
    cid,
    items: items.map((item, i) => ({ task_id: ids[i], item })),
    gold: { salt: toHex(salt), file: goldFile },
    batches: bundleBatches,
  };
  return { bundle, chain };
}

test("verifier accepts an honest bundle", () => {
  const { bundle, chain } = scenario();
  const r = verifyBundle(bundle, chain);
  assert.deepEqual(r.problems, []);
  assert.ok(r.ok);
  assert.equal(r.labels, 10);
  assert.equal(r.humans, 2);
});

test("verifier catches tampering", () => {
  const cases: Array<[string, (s: ReturnType<typeof scenario>) => void]> = [
    ["changed answer", (s) => ((s.bundle.batches[0].rows[0].answer as { chosen_id: string }).chosen_id = "r0b")],
    ["dropped row", (s) => s.bundle.batches[0].rows.pop()],
    ["flipped acceptance", (s) => (s.bundle.batches[1].rows[5].accepted = true)],
    ["swapped session key", (s) => (s.chain.enrollments[0].session_pubkey = s.chain.enrollments[1].session_pubkey)],
    ["changed item", (s) => ((s.bundle.items[0].item as { prompt: string }).prompt = "edited")],
    ["inflated count", (s) => (s.chain.certificate!.n_labels = 11)],
    ["wrong gold salt", (s) => (s.bundle.gold!.salt = toHex(utf8("other salt 12345")))],
    ["missing batch", (s) => s.bundle.batches.pop()],
    ["foreign dataset root", (s) => s.chain.certificate!.dataset_roots.push(toHex(sha256("x")))],
  ];
  for (const [name, tamper] of cases) {
    const s = scenario();
    tamper(s);
    const r = verifyBundle(s.bundle, s.chain);
    assert.ok(!r.ok, `${name} should fail`);
  }
});

test("a recorded gold reveal cannot be omitted, truncated or changed", () => {
  const { bundle, chain } = scenario();
  const gold = bundle.gold!;
  for (const value of [null, undefined, { ...gold, salt: "" }, { ...gold, salt: "broken" }, { ...gold, file: {items: []} }]) {
    const bad = { ...bundle, gold: value };
    assert.equal(verifyBundle(bad, chain).ok, false);
    assert.throws(() => verifiedExport(bad, chain));
  }
  chain.certificate!.gold_revealed = false;
  chain.certificate!.gold_file_hash = null;
  delete bundle.gold;
  assert.equal(verifyBundle(bundle, chain).ok, true);
  assert.throws(() => verifiedExport(bundle, chain), /answer key/);
});

test("verified training pairs exclude gold, are stable and detect altered exports", () => {
  const { bundle, chain } = scenario();
  const result = verifiedExport(bundle, chain);
  assert.equal(result.count, 10);
  assert.ok(!result.jsonl.includes("Question 5"));
  bundle.batches.reverse();
  assert.deepEqual(verifiedExport(bundle, chain), result);
  const lines = result.jsonl.trim().split("\n");
  assert.ok(matchesExport(result, lines.slice().reverse().join("\n")));
  assert.ok(!matchesExport(result, result.jsonl.replace("Answer A", "different")));
  assert.ok(!matchesExport(result, lines.slice(1).join("\n")));
  assert.ok(!matchesExport(result, result.jsonl + lines[0]));
  assert.ok(!matchesExport(result, [lines[0], ...lines.slice(0,-1)].join("\n")));
  assert.ok(!matchesExport(result, "invalid"));
  bundle.batches[0].rows[0].answer = {};
  assert.throws(() => verifiedExport(bundle, chain));
});

test("rejected batches never contribute training pairs", () => {
  const { bundle, chain } = scenario();
  const r = chain.rounds[0];
  r.batches[1].status = "rejected";
  r.round_root = r.batches[0].accepted_root;
  chain.campaign.dataset_roots = [r.round_root];
  Object.assign(chain.certificate!, {
    dataset_roots: [r.round_root], dataset_root: toHex(datasetRoot([fromHex(r.round_root)])!),
    n_labels: 5, n_unique_humans: 1, rows_rejected: 6,
  });
  assert.equal(verifiedExport(bundle, chain).count, 5);
  bundle.batches.push(bundle.batches[1]);
  assert.equal(verifyBundle(bundle, chain).ok, false);
});
