// Session keys: raw secp256k1 over a 32-byte digest, 64-byte r‖s, low-S only.
// The contract checks receipts the same way (`is_low_s` + `secp256k1_verify`).
import { secp256k1 } from "@noble/curves/secp256k1";
import { Bytes, hash32 } from "./bytes.js";

export interface SessionKey {
  privateKey: Bytes;
  /** 33-byte compressed public key. */
  publicKey: Bytes;
}

export function newSessionKey(): SessionKey {
  const privateKey = secp256k1.utils.randomPrivateKey();
  return { privateKey, publicKey: secp256k1.getPublicKey(privateKey, true) };
}

export function sessionKeyFrom(privateKey: Bytes): SessionKey {
  return { privateKey, publicKey: secp256k1.getPublicKey(privateKey, true) };
}

/** Deterministic (RFC 6979), always low-S. */
export function signDigest(privateKey: Bytes, digest: Bytes): Bytes {
  return secp256k1.sign(hash32("digest", digest), privateKey, { lowS: true }).toCompactRawBytes();
}

/** Rejects high-S signatures, like the contract. */
export function verifyDigest(publicKey: Bytes, digest: Bytes, signature: Bytes): boolean {
  if (signature.length !== 64 || digest.length !== 32) return false;
  try {
    return secp256k1.verify(signature, digest, publicKey, { lowS: true });
  } catch {
    return false;
  }
}

const N = secp256k1.CURVE.n;

export function isLowS(signature: Bytes): boolean {
  if (signature.length !== 64) return false;
  let s = 0n;
  for (const b of signature.slice(32)) s = (s << 8n) | BigInt(b);
  return s > 0n && s <= N >> 1n;
}

/** The malleated twin (r, n − s): valid math, but rejected as high-S. */
export function toHighS(signature: Bytes): Bytes {
  let s = 0n;
  for (const b of signature.slice(32)) s = (s << 8n) | BigInt(b);
  let hs = N - s;
  const out = signature.slice();
  for (let i = 63; i >= 32; i--) {
    out[i] = Number(hs & 0xffn);
    hs >>= 8n;
  }
  return out;
}
