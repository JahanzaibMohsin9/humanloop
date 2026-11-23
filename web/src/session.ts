// Per-campaign session keys and the worker's own copy of what they signed.
// Kept in this browser only; losing the key means you can't continue in that
// campaign (your on-chain seat is bound to its public key).
import { SessionKey, fromHex, newSessionKey, sessionKeyFrom, toHex } from "@humanloop/proofs";

const k = (contract: string, cid: number, address: string, what: string) => `hl:${what}:${contract}:${cid}:${address}`;

function read<T>(key: string): T | null {
  try {
    const v = localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : null;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full or blocked: signing still works this session */
  }
}

export function loadSession(contract: string, cid: number, address: string): SessionKey | null {
  const hex = read<string>(k(contract, cid, address, "session"));
  return hex ? sessionKeyFrom(fromHex(hex)) : null;
}

/** A fresh key for a new enrollment (stored before the Enroll tx is sent). */
export function createSession(contract: string, cid: number, address: string): SessionKey {
  const s = newSessionKey();
  write(k(contract, cid, address, "pending-session"), toHex(s.privateKey));
  return s;
}

/** Called once the Enroll tx lands: the pending key becomes the campaign key. */
export function commitSession(contract: string, cid: number, address: string) {
  const hex = read<string>(k(contract, cid, address, "pending-session"));
  if (hex) write(k(contract, cid, address, "session"), hex);
}

export function pendingSession(contract: string, cid: number, address: string): SessionKey | null {
  const hex = read<string>(k(contract, cid, address, "pending-session"));
  return hex ? sessionKeyFrom(fromHex(hex)) : null;
}

export type SignedAnswers = Record<string, { answer: unknown; nonce: string; sig: string }>;

export function loadAnswers(contract: string, cid: number, address: string): SignedAnswers {
  return read<SignedAnswers>(k(contract, cid, address, "answers")) ?? {};
}

export function saveAnswer(contract: string, cid: number, address: string, taskId: string, row: SignedAnswers[string]) {
  const all = loadAnswers(contract, cid, address);
  all[taskId] = row;
  write(k(contract, cid, address, "answers"), all);
}

export function requesterToken(cid: number): string | null {
  return read<string>(`hl:requester:${cid}`);
}

export function saveRequesterToken(cid: number, token: string) {
  write(`hl:requester:${cid}`, token);
}

export function rememberAddress(address: string | null) {
  if (address) write("hl:address", address);
  else localStorage.removeItem("hl:address");
}

export const lastAddress = () => read<string>("hl:address");
