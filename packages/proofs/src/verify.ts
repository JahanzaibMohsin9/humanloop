// Dataset verifier: checks a public audit bundle against what the contract
// recorded on chain. It runs the same in Node and in the browser (the
// certificate page's drag-and-drop check).
//
// What it proves, row by row:
//   1. the row's task is one of the items committed in `item_root` at creation;
//   2. the answer was signed (low-S) by the session key of an enrolled ME ID;
//   3. the batch's rows hash to the `batch_root` the worker signed a receipt for;
//   4. the accepted rows hash to the `accepted_root` the contract recorded;
//   5. those roots chain up to the certificate's `dataset_root`;
//   6. the contract-computed counts match the rows;
//   7. the revealed gold file matches the commitment made at creation.
import { Bytes, fromBase64, fromHex, sha256, toHex } from "./bytes.js";
import { Ctx, datasetRoot, goldCommitment, receiptHash } from "./encoding.js";
import { jcs } from "./jcs.js";
import { merkleRoot } from "./merkle.js";
import { answerDigest, answerHash, batchRoots, itemRoot, rowLeaf, taskId } from "./rows.js";
import { verifyDigest } from "./sig.js";

// ── On-chain shapes (the contract's query JSON) ─────────────────────────────

export interface ChainBatch {
  enrollment_id: number;
  batch_seq: number;
  batch_root: string; // hex
  submitted_count: number;
  accepted_count: number;
  gold_count: number;
  accepted_subtree: string; // hex
  accepted_root: string; // hex
  receipt_sig: string; // base64
  value: string;
  status: "pending" | "disputed" | "accepted" | "rejected";
  /** v0.3+: credited after its round was finalized, so it has its own dataset root. */
  late?: boolean;
  challenge?: { rows: number[]; reason: string; bond?: string; challenged_at?: number; outcome?: string | null; resolved_at?: number | null } | null;
}

export interface ChainRound {
  round: number;
  status: "proposed" | "finalized";
  batches: ChainBatch[];
  round_root?: string | null;
}

export interface ChainCampaign {
  terms_hash?: string;
  id: number;
  item_root: string;
  gold_commitment: string;
  dataset_roots: string[];
  min_kyc_level: number;
}

export interface ChainCertificate {
  terms_hash?: string;
  cid: number;
  dataset_root?: string | null;
  dataset_roots: string[];
  item_root: string;
  n_labels: number;
  n_unique_humans: number;
  max_labels_per_human: number;
  rows_settled: number;
  rows_rejected: number;
  gold_credited: number;
  gold_revealed: boolean;
  gold_file_hash?: string | null;
}

export interface ChainEnrollment {
  enrollment_id: number;
  did: string;
  address: string;
  session_pubkey: string; // base64
}

// ── Audit bundle (published next to the certificate) ────────────────────────

export interface BundleRow {
  task_id: string; // hex
  answer: unknown;
  nonce: string;
  sig: string; // base64
  accepted: boolean;
  gold: boolean;
  /** QA reason code for a rejected row. */
  reason?: string;
}

export interface BundleBatch {
  round: number;
  index: number;
  enrollment_id: number;
  batch_seq: number;
  rows: BundleRow[];
}

export interface GoldFile {
  /** Task ids (hex) of the gold items and their expected answers. */
  items: { task_id: string; expected: unknown }[];
}

export interface AuditBundle {
  format: "humanloop/audit/v1";
  chain_id: string;
  contract: string;
  cid: number;
  items: { task_id: string; item: unknown }[];
  gold?: { salt: string; file: GoldFile } | null;
  batches: BundleBatch[];
}

export interface OnChain {
  campaign: ChainCampaign;
  certificate?: ChainCertificate | null;
  rounds: ChainRound[];
  enrollments: ChainEnrollment[];
  /** Where the chain data was read (set by readOnChain). The bundle must name this contract. */
  source?: { lcd: string; contract: string; chain_id?: string };
}

export interface Check {
  name: string;
  ok: boolean;
  detail?: string;
}

export interface VerifyReport {
  ok: boolean;
  checks: Check[];
  rows: number;
  labels: number;
  humans: number;
  /** One problem per line, for display. */
  problems: string[];
}

/** sha256 of the canonical gold file (what `gold_file_hash` commits to). */
export const goldFileHash = (file: GoldFile): Bytes => sha256(jcs(file));

export function verifyBundle(bundle: AuditBundle, chain: OnChain): VerifyReport {
  try {
    return inspectBundle(bundle, chain);
  } catch (error) {
    // Dragged files and coordinator responses are untrusted JSON.
    const detail = error instanceof Error ? error.message : "Invalid audit data";
    return { ok: false, checks: [{ name: "Malformed bundle", ok: false, detail }],
      problems: ["Malformed bundle: " + detail], labels: 0, rows: 0, humans: 0 };
  }
}

function inspectBundle(bundle: AuditBundle, chain: OnChain): VerifyReport {
  const checks: Check[] = [];
  const problems: string[] = [];
  const check = (name: string, ok: boolean, detail?: string) => {
    checks.push({ name, ok, detail });
    if (!ok) problems.push(detail ? `${name}: ${detail}` : name);
    return ok;
  };
  const ctx: Ctx = { chainId: bundle.chain_id, contract: bundle.contract };
  const cid = bundle.cid;
  check("bundle format", bundle.format === "humanloop/audit/v1", `got ${bundle.format}`);
  check("campaign id", chain.campaign.id === cid && (!chain.certificate || chain.certificate.cid === cid), `bundle ${cid}, chain ${chain.campaign.id}`);
  if (chain.source) {
    check("bundle names the contract that was read", bundle.contract === chain.source.contract, `bundle ${bundle.contract}, read ${chain.source.contract}`);
    if (chain.source.chain_id) check("bundle names the chain that was read", bundle.chain_id === chain.source.chain_id, `bundle ${bundle.chain_id}`);
  }

  // 1. Items.
  const items = new Map<string, unknown>();
  let itemsOk = true;
  for (const it of bundle.items) {
    if (toHex(taskId(it.item)) !== it.task_id) {
      itemsOk = false;
      problems.push(`item ${it.task_id.slice(0, 12)}… does not hash to its task_id`);
    }
    items.set(it.task_id, it.item);
  }
  check("items hash to their task ids", itemsOk);
  const root = bundle.items.length ? toHex(itemRoot(bundle.items.map((i) => fromHex(i.task_id)))) : "";
  check("items match the on-chain item_root", root === chain.campaign.item_root && (!chain.certificate || chain.certificate.item_root === root), `computed ${root.slice(0, 16)}…`);

  // 7. Gold reveal.
  const goldIds = new Set<string>();
  const cert = chain.certificate;
  if (cert?.gold_revealed || cert?.gold_file_hash) {
    if (!bundle.gold?.file || !bundle.gold.salt || !cert.gold_file_hash) {
      check("Gold reveal incomplete", false, "The certificate records a reveal. The committed file, salt and certificate hash are required.");
    }
  }
  if (bundle.gold) {
    const fh = goldFileHash(bundle.gold.file);
    const commitment = toHex(goldCommitment(fromHex(bundle.gold.salt), fh));
    check("gold file matches the commitment made at creation", commitment === chain.campaign.gold_commitment);
    if (chain.certificate?.gold_file_hash) {
      check("gold file matches the certificate", toHex(fh) === chain.certificate.gold_file_hash);
    }
    for (const g of bundle.gold.file.items) goldIds.add(g.task_id);
  }

  // 2–4. Batches and rows.
  const enrollments = new Map(chain.enrollments.map((e) => [e.enrollment_id, e]));
  const rounds = new Map(chain.rounds.map((r) => [r.round, r]));
  const seen = new Set<string>();
  const labelsPerHuman = new Map<number, number>();
  const covered = new Set<string>();
  let rows = 0;
  let labels = 0;
  let gold = 0;
  for (const b of bundle.batches) {
    const where = `round ${b.round} batch ${b.index}`;
    if (!Number.isSafeInteger(b.index) || covered.has(`${b.round}:${b.index}`)) {
      check(where, false, "Invalid or repeated batch index");
      continue;
    }
    const onchain = rounds.get(b.round)?.batches[b.index];
    if (!check(`${where} exists on chain`, !!onchain)) continue;
    if (!check(`${where} identity`, onchain!.enrollment_id === b.enrollment_id && onchain!.batch_seq === b.batch_seq)) continue;
    const e = enrollments.get(b.enrollment_id);
    if (!check(`${where} enrollment ${b.enrollment_id} known`, !!e)) continue;
    const pk = fromBase64(e!.session_pubkey);

    let sigsOk = true;
    const built = b.rows.map((r) => {
      if (typeof r.accepted !== "boolean" || typeof r.gold !== "boolean") throw new Error("Invalid row flags");
      const tid = fromHex(r.task_id);
      const ah = answerHash(r.answer);
      const sig = fromBase64(r.sig);
      const digest = answerDigest(ctx, { cid, enrollmentId: b.enrollment_id, taskId: tid, answerHash: ah, nonce: r.nonce });
      if (!verifyDigest(pk, digest, sig)) {
        sigsOk = false;
        problems.push(`${where}: bad answer signature on task ${r.task_id.slice(0, 12)}…`);
      }
      if (!items.has(r.task_id)) problems.push(`${where}: task ${r.task_id.slice(0, 12)}… is not a campaign item`);
      if (bundle.gold && r.gold !== goldIds.has(r.task_id)) problems.push(`${where}: gold flag wrong on ${r.task_id.slice(0, 12)}…`);
      return { taskId: tid, leaf: rowLeaf({ cid, taskId: tid, answerHash: ah, sessionPubkey: pk, sig }), accepted: r.accepted, gold: r.gold };
    });
    check(`${where} answer signatures`, sigsOk);
    check(`${where} rows are campaign items`, b.rows.every((r) => items.has(r.task_id)));

    let roots;
    try {
      roots = batchRoots(built);
    } catch (err) {
      check(`${where} rows`, false, String(err));
      continue;
    }
    const oc = onchain!;
    covered.add(`${b.round}:${b.index}`);
    check(`${where} batch_root`, toHex(roots.batchRoot) === oc.batch_root);
    check(`${where} counts`, roots.submittedCount === oc.submitted_count && roots.acceptedCount === oc.accepted_count && roots.goldCount === oc.gold_count,
      `rows give ${roots.submittedCount}/${roots.acceptedCount}/${roots.goldCount}, chain ${oc.submitted_count}/${oc.accepted_count}/${oc.gold_count}`);
    check(`${where} accepted_root`, toHex(roots.acceptedRoot) === oc.accepted_root);
    const rh = receiptHash(ctx, { cid, enrollmentId: b.enrollment_id, batchSeq: b.batch_seq, batchRoot: roots.batchRoot, submittedCount: roots.submittedCount });
    check(`${where} worker receipt signature`, verifyDigest(pk, rh, fromBase64(oc.receipt_sig)));

    if (oc.status !== "accepted") continue;
    for (const r of b.rows) {
      if (!r.accepted) continue;
      const key = `${b.enrollment_id}:${r.task_id}`;
      check(`no duplicate row ${key.slice(0, 20)}…`, !seen.has(key));
      seen.add(key);
      rows++;
      if (r.gold) gold++;
      else {
        labels++;
        labelsPerHuman.set(b.enrollment_id, (labelsPerHuman.get(b.enrollment_id) ?? 0) + 1);
      }
    }
  }

  // Every batch the contract accepted must be in the bundle; settled and
  // rejected counts come from the chain itself.
  let settled = 0;
  let rejectedRows = 0;
  const missing: string[] = [];
  for (const r of chain.rounds) {
    r.batches.forEach((b, i) => {
      if (b.status === "rejected") {
        settled += b.submitted_count;
        rejectedRows += b.submitted_count;
      } else if (b.status === "accepted") {
        settled += b.submitted_count;
        rejectedRows += b.submitted_count - b.accepted_count;
        if (!covered.has(`${r.round}:${i}`)) missing.push(`round ${r.round} batch ${i}`);
      }
    });
  }
  check("bundle covers every accepted batch", missing.length === 0, `missing ${missing.join(", ")}`);

  // 5. Roots chain to the dataset root.
  for (const r of chain.rounds.slice().sort((a, b) => a.round - b.round)) {
    if (r.status !== "finalized") continue;
    const inRoot = r.batches.filter((b) => b.status === "accepted" && !b.late).map((b) => fromHex(b.accepted_root));
    const rr = merkleRoot(inRoot);
    check(`round ${r.round} root`, (rr ? toHex(rr) : null) === (r.round_root ?? null));
  }
  // Order on chain: each finalized round's root, plus a late batch's own root
  // when its dispute was resolved after finalization. Check membership, then
  // the hash over the recorded order.
  const recorded = chain.certificate?.dataset_roots ?? chain.campaign.dataset_roots;
  const known: string[] = [];
  for (const r of chain.rounds) {
    if (r.round_root) known.push(r.round_root);
    for (const b of r.batches) if (b.status === "accepted" && b.late) known.push(b.accepted_root);
  }
  check("dataset roots cover every round and late batch", known.sort().join(",") === [...recorded].sort().join(","));
  if (chain.certificate) {
    const dr = datasetRoot(recorded.map(fromHex));
    check("dataset_root", (dr ? toHex(dr) : null) === (chain.certificate.dataset_root ?? null));
    // 6. Contract-computed counts.
    const c = chain.certificate;
    check("n_labels matches the rows", c.n_labels === labels, `rows ${labels}, certificate ${c.n_labels}`);
    check("gold_credited matches the rows", c.gold_credited === gold, `rows ${gold}, certificate ${c.gold_credited}`);
    check("rows_settled matches", c.rows_settled === settled, `rows ${settled}, certificate ${c.rows_settled}`);
    check("rows_rejected matches", c.rows_rejected === rejectedRows, `rows ${rejectedRows}, certificate ${c.rows_rejected}`);
    const maxPer = Math.max(0, ...labelsPerHuman.values());
    check("max_labels_per_human matches", c.max_labels_per_human === maxPer, `rows ${maxPer}, certificate ${c.max_labels_per_human}`);
  }
  // A human counts once they have any accepted row (gold included), like the contract.
  const humans = new Set([...seen].map((k) => k.split(":")[0])).size;
  if (chain.certificate) {
    check("n_unique_humans matches", chain.certificate.n_unique_humans === humans, `rows ${humans}, certificate ${chain.certificate.n_unique_humans}`);
  }
  return { ok: problems.length === 0, checks, rows, labels, humans, problems };
}
