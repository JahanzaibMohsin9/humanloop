import { concat, fromHex, fromBase64, toHex, sha256, Bytes } from "./bytes.js";
import pins from "../test-vectors/checkpoints.json" with { type: "json" };
import samples from "../test-vectors/proofs.json" with { type: "json" };
export const checkpoint = (cid: number) => (pins as Record<number, (typeof pins)["7"]>)[cid];
export const recordsFor = (cid: number) => (samples as Record<number, (typeof samples)["7"]>)[cid] ?? [];
type Proof = (typeof samples)["7"][number];

// CometBFT's simple tree uses a domain byte and splits at the largest
// power of two strictly below n. Transaction leaves contain SHA-256(tx).
function root(xs: Bytes[]): Bytes {
  if (!xs.length) throw Error("Empty block proof");
  if (xs.length === 1) return sha256(concat(Uint8Array.of(0), xs[0]));
  const split = 2 ** Math.floor(Math.log2(xs.length - 1));
  return sha256(concat(Uint8Array.of(1), root(xs.slice(0, split)), root(xs.slice(split))));
}
function varint(v: number | string) {
  let n = BigInt(v);
  if (n < 0n || n > 0xffffffffffffffffn) throw Error("Invalid result integer");
  const buf = [];
  while (n >= 128n) {
    buf.push(Number(n & 127n) | 128);
    n >>= 7n;
  }
  return [...buf, Number(n)];
}
// Deterministic ABCI result only. Events and log messages are not committed.
function encode(r: Proof["outcomes"][number]) {
  const data = fromBase64(r.data);
  return concat(
    Uint8Array.from([...(r.code ? [8, ...varint(r.code)] : []), ...(data.length ? [18, ...varint(data.length)] : [])]),
    data,
    Uint8Array.from([
      ...(BigInt(r.wanted) ? [40, ...varint(r.wanted)] : []),
      ...(BigInt(r.used) ? [48, ...varint(r.used)] : []),
    ]),
  );
}
export function verifyBlocks(cid: number, proofs: Proof[]) {
  const records = checkpoint(cid)?.records ?? [];
  if (!Array.isArray(proofs) || proofs.length !== records.length) throw Error("Missing or unexpected block proofs");
  records.forEach(({ hash, code, height, dataRoot, resultRoot }, i) => {
    const { tx, index, hashes, outcomes } = proofs[i];
    if (
      !Number.isInteger(index) ||
      hashes.length !== outcomes.length ||
      hashes[index] !== hash ||
      toHex(sha256(fromBase64(tx))).toUpperCase() !== hash ||
      toHex(root(hashes.map(fromHex))).toUpperCase() !== dataRoot
    )
      throw Error("Transaction inclusion failed at " + height);
    if (outcomes[index].code !== code || toHex(root(outcomes.map(encode))).toUpperCase() !== resultRoot)
      throw Error("Execution result failed at " + height);
  });
  return records;
}
