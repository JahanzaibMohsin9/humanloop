// Per-campaign session keys and the worker's own copy of what they signed.
// Kept in this browser only; losing the key means you can't continue in that
// campaign (your on-chain seat is bound to its public key).
import { SessionKey, fromHex, newSessionKey, sessionKeyFrom, smartQuery, toBase64, toHex } from "@humanloop/proofs";
import { PINNED } from "./network";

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

// ── Backups ────────────────────────────────────────────────────────────────
// Keys live only in this browser. A backup file lets the requester close the
// campaign (with the gold reveal) or a worker continue, from another browser.

export interface KeyBackup {
  format: "humanloop/requester-key/v1" | "humanloop/session-key/v1";
  contract: string;
  cid: number;
  /** Requester backups: the token that unlocks review and close. */
  requester_token?: string;
  /** Session backups: the wallet address and the per-campaign key (hex). */
  address?: string;
  session_key?: string;
  /** Session backups: the answers this browser signed, so a new browser can still check its batches. */
  answers?: SignedAnswers;
  created_at: string;
}

export function downloadJson(filename: string, value: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function requesterBackup(contract: string, cid: number, token: string): KeyBackup {
  return { format: "humanloop/requester-key/v1", contract, cid, requester_token: token, created_at: new Date().toISOString() };
}

export function sessionBackup(contract: string, cid: number, address: string): KeyBackup | null {
  const hex = read<string>(k(contract, cid, address, "session"));
  if (!hex) return null;
  const answers = loadAnswers(contract, cid, address);
  return { format: "humanloop/session-key/v1", contract, cid, address, session_key: hex, answers, created_at: new Date().toISOString() };
}

/** Parses a backup file and checks it belongs to this campaign and contract. */
export async function readBackup(file: File, want: { contract: string; cid: number; format: KeyBackup["format"] }): Promise<KeyBackup> {
  let b: KeyBackup;
  try {
    b = JSON.parse(await file.text());
  } catch {
    throw new Error("That file isn't a HumanLoop key backup.");
  }
  if (b.format !== want.format) throw new Error("That file isn't the right kind of HumanLoop key backup.");
  if (b.contract !== want.contract || b.cid !== want.cid) throw new Error(`That backup is for campaign #${b.cid}, not #${want.cid}.`);
  return b;
}

export function restoreSession(b: KeyBackup) {
  if (!b.address || !b.session_key || !/^[0-9a-f]{64}$/i.test(b.session_key)) throw new Error("The backup has no valid session key.");
  write(k(b.contract, b.cid, b.address, "session"), b.session_key.toLowerCase());
  if (b.answers) write(k(b.contract, b.cid, b.address, "answers"), { ...b.answers, ...loadAnswers(b.contract, b.cid, b.address) });
}

/** Checks a backed-up key against the session key registered on chain for this seat. */
export async function sessionKeyMatches(contract: string, cid: number, enrollmentId: number, keyHex: string) {
  if (!/^[0-9a-f]{64}$/i.test(keyHex)) return false;
  const e = await smartQuery<{ session_pubkey: string }>({ lcd: PINNED.lcd, contract }, { enrollment_by_id: { cid, enrollment_id: enrollmentId } });
  return !!e && e.session_pubkey === toBase64(sessionKeyFrom(fromHex(keyHex)).publicKey);
}
