// Tasks, answers, rows and batches. The contract never sees rows; it sees only
// batch roots and counts. These rules let anyone check that a published row
// was signed by an enrolled human and is covered by the on-chain roots.
//
//   task_id      = sha256(JCS(item))
//   item_root    = Merkle root over task_ids, sorted by bytes
//   answer_hash  = sha256(JCS(answer))      answer = {chosen_id, displayed_order, …}
//   answer sig   = session key over sha256("humanloop/answer/v1" ‖ lp(chain_id) ‖
//                  lp(contract) ‖ cid ‖ enrollment_id ‖ task_id ‖ answer_hash ‖ lp(nonce))
//   leaf         = sha256(0x00 ‖ cid ‖ task_id ‖ answer_hash ‖ session_pubkey ‖ sig)
//   batch_root   = Merkle root over a batch's leaves, sorted by task_id
//   subtree      = Merkle root over the accepted leaves (same order); 32 zero bytes if none
import { Bytes, compareBytes, concat, hash32, lp16, sha256, u64, utf8 } from "./bytes.js";
import { ANSWER_DOMAIN, Ctx, ZERO32, acceptedRoot, validNonce } from "./encoding.js";
import { jcs } from "./jcs.js";
import { merkleRoot } from "./merkle.js";

export const taskId = (item: unknown): Bytes => sha256(jcs(item));

export function sortedUnique(ids: Bytes[]): Bytes[] {
  const sorted = ids.slice().sort(compareBytes);
  for (let i = 1; i < sorted.length; i++) {
    if (compareBytes(sorted[i - 1], sorted[i]) === 0) throw new Error("duplicate task_id");
  }
  return sorted;
}

/** Merkle root over the campaign's task ids (sorted), committed at creation. */
export function itemRoot(taskIds: Bytes[]): Bytes {
  const root = merkleRoot(sortedUnique(taskIds));
  if (!root) throw new Error("a campaign needs at least one item");
  return root;
}

export const answerHash = (answer: unknown): Bytes => sha256(jcs(answer));

export function answerDigest(
  ctx: Ctx,
  a: { cid: number; enrollmentId: number; taskId: Bytes; answerHash: Bytes; nonce: string },
): Bytes {
  if (!validNonce(a.nonce)) throw new Error("nonce must be 8–64 of [A-Za-z0-9_-]");
  return sha256(
    concat(
      utf8(ANSWER_DOMAIN),
      lp16(ctx.chainId),
      lp16(ctx.contract),
      u64(a.cid),
      u64(a.enrollmentId),
      hash32("task_id", a.taskId),
      hash32("answer_hash", a.answerHash),
      lp16(a.nonce),
    ),
  );
}

export function rowLeaf(r: { cid: number; taskId: Bytes; answerHash: Bytes; sessionPubkey: Bytes; sig: Bytes }): Bytes {
  if (r.sessionPubkey.length !== 33) throw new Error("session_pubkey must be 33 bytes");
  if (r.sig.length !== 64) throw new Error("sig must be 64 bytes");
  return sha256(
    concat(
      new Uint8Array([0x00]),
      u64(r.cid),
      hash32("task_id", r.taskId),
      hash32("answer_hash", r.answerHash),
      r.sessionPubkey,
      r.sig,
    ),
  );
}

export interface BatchRow {
  taskId: Bytes;
  leaf: Bytes;
  accepted: boolean;
  gold: boolean;
}

export interface BatchRoots {
  batchRoot: Bytes;
  submittedCount: number;
  acceptedCount: number;
  goldCount: number;
  acceptedSubtree: Bytes;
  acceptedRoot: Bytes;
  /** The rows in tree order (sorted by task_id). */
  ordered: BatchRow[];
}

/** Everything the operator puts on chain for one batch, from its rows. */
export function batchRoots(rows: BatchRow[]): BatchRoots {
  if (rows.length === 0) throw new Error("empty batch");
  const ordered = rows.slice().sort((a, b) => compareBytes(a.taskId, b.taskId));
  sortedUnique(ordered.map((r) => r.taskId));
  // A rejected gold row stays rejected and earns no gold credit.
  const accepted = ordered.filter((r) => r.accepted);
  const acceptedSubtree = merkleRoot(accepted.map((r) => r.leaf)) ?? ZERO32;
  return {
    batchRoot: merkleRoot(ordered.map((r) => r.leaf))!,
    submittedCount: ordered.length,
    acceptedCount: accepted.length,
    goldCount: accepted.filter((r) => r.gold).length,
    acceptedSubtree,
    acceptedRoot: acceptedRoot(accepted.length, acceptedSubtree),
    ordered,
  };
}
