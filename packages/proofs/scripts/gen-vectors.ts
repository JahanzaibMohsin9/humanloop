// Writes test-vectors/encodings.json. The Rust test `matches_typescript_vectors`
// (contracts/humanloop/src/encoding.rs) recomputes every value and must agree.
//   npm run vectors -w @humanloop/proofs
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  Ctx,
  acceptedRoot,
  chainReceipt,
  datasetRoot,
  enrollPayload,
  goldCommitment,
  merkleRoot,
  receiptHash,
  sessionKeyFrom,
  sha256,
  signDigest,
  toBase64,
  toHex,
  toHighS,
  utf8,
} from "../src/index.js";

const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "test-vectors", "encodings.json");
const ctx: Ctx = { chainId: "mechain_400-1", contract: "me1upp6z6ygqxwvres4w3vy7qa2q9vr3rlp3w2w9glxgeylux3ff8fs26xs75" };
const h = (s: string) => sha256(s);
const leaves = (n: number) => Array.from({ length: n }, (_, i) => h(`leaf ${i}`));

// A fixed, PUBLIC test key: never use it for anything real.
const key = sessionKeyFrom(sha256("humanloop public test session key"));

const enroll = [
  { cid: 1, sessionPubkey: key.publicKey, termsHash: h("terms v1"), nonce: "nonce-0001", expiry: 1_800_000_000 },
  { cid: 9_007_199_254_740_991, sessionPubkey: new Uint8Array(33).fill(3), termsHash: new Uint8Array(32), nonce: "A_b-".repeat(16), expiry: 0 },
].map((p) => ({
  chain_id: ctx.chainId,
  contract: ctx.contract,
  cid: p.cid,
  session_pubkey: toBase64(p.sessionPubkey),
  terms_hash: toHex(p.termsHash),
  nonce: p.nonce,
  expiry: p.expiry,
  payload: enrollPayload(ctx, p),
}));
// Escaping: a contract address with characters JCS must escape.
const odd: Ctx = { chainId: "chain\"with\\quotes\n", contract: "me1\u0001ctl" };
enroll.push({
  chain_id: odd.chainId,
  contract: odd.contract,
  cid: 2,
  session_pubkey: toBase64(key.publicKey),
  terms_hash: toHex(h("x")),
  nonce: "12345678",
  expiry: 5,
  payload: enrollPayload(odd, { cid: 2, sessionPubkey: key.publicKey, termsHash: h("x"), nonce: "12345678", expiry: 5 }),
});

const receipts = [
  { cid: 1, enrollmentId: 1, batchSeq: 0, batchRoot: h("batch a"), submittedCount: 10 },
  { cid: 2 ** 40, enrollmentId: 77, batchSeq: 3, batchRoot: h("batch b"), submittedCount: 50 },
].map((r) => {
  const hash = receiptHash(ctx, r);
  const sig = signDigest(key.privateKey, hash);
  return {
    chain_id: ctx.chainId,
    contract: ctx.contract,
    cid: r.cid,
    enrollment_id: r.enrollmentId,
    batch_seq: r.batchSeq,
    batch_root: toHex(r.batchRoot),
    submitted_count: r.submittedCount,
    hash: toHex(hash),
    session_pubkey: toBase64(key.publicKey),
    sig_low_s: toBase64(sig),
    sig_high_s: toBase64(toHighS(sig)),
  };
});

const merkle = [1, 2, 3, 4, 5, 7, 8, 13].map((n) => ({
  leaves: leaves(n).map(toHex),
  root: toHex(merkleRoot(leaves(n))!),
}));

const accepted = [
  { count: 0, subtree: new Uint8Array(32) },
  { count: 12, subtree: h("subtree") },
].map((a) => ({ count: a.count, subtree: toHex(a.subtree), root: toHex(acceptedRoot(a.count, a.subtree)) }));

const dataset = [1, 3].map((n) => ({ roots: leaves(n).map(toHex), root: toHex(datasetRoot(leaves(n))!) }));

const gold = [{ salt: toHex(utf8("0123456789abcdef")), file_hash: toHex(h("gold file")) }].map((g) => ({
  ...g,
  commitment: toHex(goldCommitment(Buffer.from(g.salt, "hex"), Buffer.from(g.file_hash, "hex"))),
}));

let acc: Uint8Array = new Uint8Array(32);
const chain = receipts.map((r) => {
  const prev = toHex(acc);
  acc = chainReceipt(acc, Buffer.from(r.hash, "hex"));
  return { prev, receipt_hash: r.hash, next: toHex(acc) };
});

writeFileSync(
  OUT,
  JSON.stringify(
    {
      description:
        "HumanLoop encodings from packages/proofs (TypeScript). contracts/humanloop recomputes each one in Rust. The session key is a public test key.",
      enroll_payload: enroll,
      receipt: receipts,
      merkle,
      accepted_root: accepted,
      dataset_root: dataset,
      gold_commitment: gold,
      chain_receipt: chain,
    },
    null,
    2,
  ) + "\n",
);
console.log(`wrote ${path.relative(process.cwd(), OUT)}`);
