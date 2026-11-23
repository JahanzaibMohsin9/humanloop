// Byte-exact mirror of contracts/humanloop/src/encoding.rs. Any change here
// must be mirrored there and covered by test-vectors/encodings.json, which the
// Rust tests check (`matches_typescript_vectors`).
//
// * integers: u64 big-endian; strings in binary preimages: u16 length prefix
// * signed JSON payloads: RFC 8785 (JCS)
// * Merkle: node = sha256(0x01 ‖ l ‖ r), an odd node is promoted unchanged
import { Bytes, MAX_JSON_INT, concat, hash32, lp16, sha256, toBase64, toHex, u64, utf8 } from "./bytes.js";
import { jcs } from "./jcs.js";

export const ENROLL_DOMAIN = "humanloop/enroll/v1";
export const RECEIPT_DOMAIN = "humanloop/receipt/v1";
export const ANSWER_DOMAIN = "humanloop/answer/v1";
export const API_DOMAIN = "humanloop/api/v1";

export interface Ctx {
  /** Chain id, e.g. "mechain_400-1". */
  chainId: string;
  /** The humanloop contract address. */
  contract: string;
}

function safeInt(name: string, n: number): number {
  if (!Number.isSafeInteger(n) || n < 0 || n > MAX_JSON_INT) throw new Error(`${name} must be an integer in 0..2^53-1`);
  return n;
}

/** Nonces are 8–64 characters of `[A-Za-z0-9_-]`, so they never need escaping. */
export const validNonce = (nonce: string): boolean => /^[A-Za-z0-9_-]{8,64}$/.test(nonce);

/**
 * The exact text a worker signs with `signArbitrary` (ADR-36) for the relayed
 * `enroll_for`: JCS of {chain_id, cid, contract, domain, expiry, nonce,
 * session_pubkey (base64), terms_hash (lowercase hex)}.
 */
export function enrollPayload(
  ctx: Ctx,
  p: { cid: number; sessionPubkey: Bytes; termsHash: Bytes; nonce: string; expiry: number },
): string {
  return jcs({
    chain_id: ctx.chainId,
    cid: safeInt("cid", p.cid),
    contract: ctx.contract,
    domain: ENROLL_DOMAIN,
    expiry: safeInt("expiry", p.expiry),
    nonce: p.nonce,
    session_pubkey: toBase64(p.sessionPubkey),
    terms_hash: toHex(p.termsHash),
  });
}

/**
 * What the worker's session key signs to confirm a batch:
 * sha256("humanloop/receipt/v1" ‖ lp(chain_id) ‖ lp(contract) ‖ cid ‖
 *        enrollment_id ‖ batch_seq ‖ batch_root ‖ submitted_count)
 */
export function receiptHash(
  ctx: Ctx,
  r: { cid: number; enrollmentId: number; batchSeq: number; batchRoot: Bytes; submittedCount: number },
): Bytes {
  return sha256(
    concat(
      utf8(RECEIPT_DOMAIN),
      lp16(ctx.chainId),
      lp16(ctx.contract),
      u64(r.cid),
      u64(r.enrollmentId),
      u64(r.batchSeq),
      hash32("batch_root", r.batchRoot),
      u64(r.submittedCount),
    ),
  );
}

/** sha256(0x03 ‖ accepted_count ‖ accepted_subtree) */
export const acceptedRoot = (acceptedCount: number, acceptedSubtree: Bytes): Bytes =>
  sha256(concat(new Uint8Array([0x03]), u64(acceptedCount), hash32("accepted_subtree", acceptedSubtree)));

/** sha256(0x02 ‖ root_1 ‖ … ‖ root_n); null for no roots. */
export function datasetRoot(roots: Bytes[]): Bytes | null {
  if (roots.length === 0) return null;
  return sha256(concat(new Uint8Array([0x02]), ...roots.map((r) => hash32("root", r))));
}

/** sha256(salt ‖ gold_file_hash) */
export const goldCommitment = (salt: Bytes, goldFileHash: Bytes): Bytes => sha256(concat(salt, goldFileHash));

/** sha256(prev ‖ receipt_hash): the per-enrollment receipts accumulator. */
export const chainReceipt = (prev: Bytes, receiptHashValue: Bytes): Bytes =>
  sha256(concat(hash32("prev", prev), hash32("receipt_hash", receiptHashValue)));

/** Starting value of `receipts_acc`. */
export const ZERO32 = new Uint8Array(32);

/**
 * What a worker's session key signs to authenticate a coordinator request
 * (off-chain only): sha256("humanloop/api/v1" ‖ lp(chain_id) ‖ lp(contract) ‖
 * lp(method) ‖ lp(path) ‖ cid ‖ enrollment_id ‖ unix_seconds)
 */
export function apiDigest(
  ctx: Ctx,
  a: { method: string; path: string; cid: number; enrollmentId: number; ts: number },
): Bytes {
  return sha256(
    concat(
      utf8(API_DOMAIN),
      lp16(ctx.chainId),
      lp16(ctx.contract),
      lp16(a.method.toUpperCase()),
      lp16(a.path),
      u64(a.cid),
      u64(a.enrollmentId),
      u64(a.ts),
    ),
  );
}
