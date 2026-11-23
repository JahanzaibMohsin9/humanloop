// Merkle trees: node = sha256(0x01 ‖ l ‖ r); an odd last node is promoted
// unchanged to the next level. Same as `merkle_root` in encoding.rs.
import { Bytes, concat, equalBytes, hash32, sha256 } from "./bytes.js";

const NODE = new Uint8Array([0x01]);

export const merkleNode = (l: Bytes, r: Bytes): Bytes => sha256(concat(NODE, l, r));

/** Root of `leaves` in the given order; null for no leaves. */
export function merkleRoot(leaves: Bytes[]): Bytes | null {
  if (leaves.length === 0) return null;
  let level = leaves.map((l) => hash32("leaf", l));
  while (level.length > 1) {
    const next: Bytes[] = [];
    for (let i = 0; i < level.length; i += 2) {
      next.push(i + 1 < level.length ? merkleNode(level[i], level[i + 1]) : level[i]);
    }
    level = next;
  }
  return level[0];
}

/** One step of an inclusion proof: the sibling and which side it sits on. */
export interface ProofStep {
  sibling: Bytes;
  /** "L": the sibling is the left node; "R": the right one. */
  side: "L" | "R";
}

/** Inclusion proof for `leaves[index]`. Promoted levels add no step. */
export function merkleProof(leaves: Bytes[], index: number): ProofStep[] {
  if (index < 0 || index >= leaves.length) throw new Error("index out of range");
  const proof: ProofStep[] = [];
  let level = leaves.slice();
  let i = index;
  while (level.length > 1) {
    const sib = i ^ 1;
    if (sib < level.length) proof.push({ sibling: level[sib], side: sib < i ? "L" : "R" });
    const next: Bytes[] = [];
    for (let j = 0; j < level.length; j += 2) {
      next.push(j + 1 < level.length ? merkleNode(level[j], level[j + 1]) : level[j]);
    }
    level = next;
    i >>= 1;
  }
  return proof;
}

export function verifyMerkleProof(leaf: Bytes, proof: ProofStep[], root: Bytes): boolean {
  let acc = leaf;
  for (const step of proof) acc = step.side === "L" ? merkleNode(step.sibling, acc) : merkleNode(acc, step.sibling);
  return equalBytes(acc, root);
}
