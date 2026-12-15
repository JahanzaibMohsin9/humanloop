/** Local stress test. No network or wallet. Each sample runs in a fresh Node process. */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { cpus } from "node:os";
import { writeFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import {
  answerDigest,
  answerHash,
  batchRoots,
  receiptHash,
  itemRoot,
  taskId,
  signDigest,
  sessionKeyFrom,
  rowLeaf,
  toHex,
  fromHex,
  toBase64,
  sha256,
  merkleRoot,
  datasetRoot,
  goldFileHash,
  goldCommitment,
  verifyBundle,
  verifiedExport,
  verifyDigest,
  matchesExport,
  type OnChain,
  type AuditBundle,
} from "../src/index.js";
import { makePack } from "../src/pack.js";
const sizes = [100, 1000, 10000];
const ctx = { chainId: "synthetic-local", contract: "local-only" };
const cid = 9000001;
const roundLimit = 50;
function run(n: number) {
  const time = <T>(fn: () => T): [T, number] => {
    const t = performance.now();
    const result = fn();
    return [result, Math.round((performance.now() - t) * 100) / 100];
  };
  const terms = "Synthetic local workload only";
  const terms_hash = toHex(sha256(terms));
  const file = { items: [] };
  const salt = sha256("local");
  const gold_hash = goldFileHash(file);
  const bundle: AuditBundle = {
    cid,
    chain_id: ctx.chainId,
    contract: ctx.contract,
    format: "humanloop/audit/v1",
    items: [],
    batches: [],
    gold: { file, salt: toHex(salt) },
  };
  for (let j = 0; j < 100; j++) {
    const item = {
      prompt: "Synthetic prompt " + j,
      responses: [
        { id: "a", text: "Response A " + j },
        { id: "b", text: "Response B " + j },
      ],
    };
    bundle.items.push({ item, task_id: toHex(taskId(item)) });
  }
  const ids = bundle.items.map((i) => fromHex(i.task_id));
  const item_root = toHex(itemRoot(ids));
  const batches: OnChain["rounds"][number]["batches"] = [];
  const enrollments: OnChain["enrollments"] = [];
  const signatures: { key: Uint8Array; digest: Uint8Array; sig: Uint8Array }[] = [];
  const leaves: Parameters<typeof batchRoots>[0][] = [];
  for (let seat = 1; seat <= n / 100; seat++) {
    const k = sessionKeyFrom(sha256("public workload key " + seat));
    enrollments.push({
      enrollment_id: seat,
      session_pubkey: toBase64(k.publicKey),
      address: "local" + seat,
      did: "synthetic" + seat,
    });
    for (let seq = 1; seq <= 5; seq++) {
      const rows: AuditBundle["batches"][number]["rows"] = [];
      const chunk: (typeof leaves)[number] = [];
      for (let j = (seq - 1) * 20; j < seq * 20; j++) {
        const answer = { chosen_id: (seat + j) % 3 ? "a" : "b", displayed_order: ["a", "b"] };
        const nonce = "synthetic_" + seat + "_" + j;
        const payload = { cid, taskId: ids[j], answerHash: answerHash(answer) };
        const digest = answerDigest(ctx, { ...payload, enrollmentId: seat, nonce });
        const sig = signDigest(k.privateKey, digest);
        signatures.push({ key: k.publicKey, digest, sig });
        const leaf = rowLeaf({ ...payload, sig, sessionPubkey: k.publicKey });
        chunk.push({ leaf, taskId: ids[j], accepted: true, gold: false });
        rows.push({ task_id: toHex(ids[j]), answer, nonce, sig: toBase64(sig), accepted: true, gold: false });
      }
      leaves.push(chunk);
      const roots = batchRoots(chunk);
      const receipt = signDigest(
        k.privateKey,
        receiptHash(ctx, { cid, enrollmentId: seat, batchSeq: seq, batchRoot: roots.batchRoot, submittedCount: 20 }),
      );
      bundle.batches.push({
        round: 1 + Math.floor(batches.length / roundLimit),
        index: batches.length % roundLimit,
        enrollment_id: seat,
        batch_seq: seq,
        rows,
      });
      batches.push({
        enrollment_id: seat,
        batch_seq: seq,
        submitted_count: 20,
        accepted_count: 20,
        gold_count: 0,
        batch_root: toHex(roots.batchRoot),
        accepted_subtree: toHex(roots.acceptedSubtree),
        accepted_root: toHex(roots.acceptedRoot),
        status: "accepted",
        receipt_sig: toBase64(receipt),
        value: "0",
      });
    }
  }
  const [roots, roots_ms] = time(() =>
    Array.from(
      { length: Math.ceil(batches.length / roundLimit) },
      (_, i) => merkleRoot(leaves.slice(i * roundLimit, (i + 1) * roundLimit).map((l) => batchRoots(l).acceptedRoot))!,
    ),
  );
  const dataset_roots = roots.map(toHex);
  const campaign = {
    id: cid,
    item_root,
    terms_hash,
    gold_commitment: toHex(goldCommitment(salt, gold_hash)),
    dataset_roots,
    min_kyc_level: 0,
    ledger: { paid_total: "0", fees_total: "0" },
  };
  const chain: OnChain = {
    campaign,
    rounds: dataset_roots.map((round_root, i) => ({
      round: i + 1,
      batches: batches.slice(i * roundLimit, (i + 1) * roundLimit),
      round_root,
      status: "finalized",
    })),
    enrollments,
    certificate: {
      cid,
      terms_hash,
      dataset_roots,
      dataset_root: toHex(datasetRoot(roots)!),
      item_root,
      n_labels: n,
      n_unique_humans: n / 100,
      max_labels_per_human: 100,
      rows_settled: n,
      rows_rejected: 0,
      gold_credited: 0,
      gold_revealed: true,
      gold_file_hash: toHex(gold_hash),
    },
  };
  const [valid, signature_ms] = time(() => signatures.every((s) => verifyDigest(s.key, s.digest, s.sig)));
  const [audit, verify_ms] = time(() => verifyBundle(bundle, chain));
  if (!valid || !audit.ok || audit.labels !== n) throw Error(audit.problems[0] || "Verification mismatch");
  const [exported, export_ms] = time(() => verifiedExport(bundle, chain));
  const [pack, pack_ms] = time(() => makePack({ bundle, chain, terms }));
  const [caught, tamper_ms] = time(
    () => !matchesExport(exported, exported.jsonl.slice(exported.jsonl.indexOf("\n") + 1)),
  );
  if (!caught || exported.count !== n) throw Error("Missing row went undetected");
  return {
    labels: n,
    rounds: roots.length,
    batches: batches.length,
    verify_ms,
    signature_ms,
    signatures_per_second: Math.round((n * 1000) / signature_ms),
    roots_ms,
    export_ms,
    pack_ms,
    pack_bytes: pack.byteLength,
    peak_rss_mib: Math.round(process.resourceUsage().maxRSS / 1024),
    tamper_ms,
    missing_row_detected: caught,
    training_sha256: exported.digest,
  };
}
const args = process.argv.slice(2);
if (args[0] === "--sample" && sizes.includes(Number(args[1]))) {
  console.log(JSON.stringify(run(Number(args[1]))));
} else {
  const requested = args.filter((a) => a !== "--save");
  const selected = requested.length ? [Number(requested[0])] : sizes;
  if (
    requested.length > 1 ||
    !selected.every((n) => sizes.includes(n)) ||
    (requested.length && args.includes("--save"))
  )
    throw Error("Use npm run scale [-- 100|1000|10000] or npm run scale -- --save for the complete set.");
  const repetitions = 5;
  const metrics = [
    "verify_ms",
    "signature_ms",
    "signatures_per_second",
    "roots_ms",
    "export_ms",
    "pack_ms",
    "peak_rss_mib",
    "tamper_ms",
  ] as const;
  const results = selected.map((n) => {
    const samples = Array.from({ length: repetitions }, (_, trial) => {
      console.error("Measuring " + n + " local labels · " + (trial + 1) + " of " + repetitions);
      const child = spawnSync(
        process.execPath,
        ["--import", "tsx", fileURLToPath(import.meta.url), "--sample", String(n)],
        { encoding: "utf8" },
      );
      if (child.status !== 0) throw Error(child.stderr || "Benchmark child failed");
      const sample: ReturnType<typeof run> = JSON.parse(child.stdout);
      return sample;
    });
    const first = samples[0];
    if (
      !samples.every(
        (s) =>
          s.training_sha256 === first.training_sha256 &&
          s.missing_row_detected &&
          s.pack_bytes === first.pack_bytes &&
          s.labels === n,
      )
    )
      throw Error("Workload changed between repetitions");
    const summary = { ...first };
    const ranges = Object.fromEntries(
      metrics.map((key) => {
        const sorted = samples.map((s) => s[key]).sort((a, b) => a - b);
        summary[key] = sorted[Math.floor(sorted.length / 2)];
        return [key, [sorted[0], sorted[sorted.length - 1]]];
      }),
    );
    return { ...summary, ranges, samples };
  });
  const output = {
    source: "synthetic-local",
    runtime: process.version,
    platform: process.platform,
    arch: process.arch,
    cpu: cpus()[0].model,
    repetitions,
    statistic: "median",
    results,
  };
  const serialized = JSON.stringify(output, null, 2) + "\n";
  process.stdout.write(serialized);
  if (args.includes("--save")) writeFileSync(new URL("../test-vectors/scale.json", import.meta.url), serialized);
}
