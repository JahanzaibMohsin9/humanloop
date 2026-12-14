// SQLite via Node's built-in `node:sqlite` (no native dependency).
import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS drafts (
  id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  spec TEXT NOT NULL,           -- JSON: the requester's campaign spec (items, gold, terms, …)
  gold_salt TEXT NOT NULL,      -- hex, secret until close
  gold_file TEXT NOT NULL,      -- JSON (canonical gold file), secret until close
  gold_file_hash TEXT NOT NULL,
  item_root TEXT NOT NULL,
  terms_hash TEXT NOT NULL,
  msg TEXT NOT NULL,            -- JSON create_campaign msg
  funds TEXT NOT NULL,          -- umec
  cid INTEGER
);
CREATE TABLE IF NOT EXISTS campaigns (
  cid INTEGER PRIMARY KEY,
  draft_id TEXT NOT NULL REFERENCES drafts(id),
  requester TEXT NOT NULL,
  answers_per_item INTEGER NOT NULL,
  gold_every INTEGER NOT NULL,
  registered_at INTEGER NOT NULL,
  hidden INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS evaluations (
  cid INTEGER PRIMARY KEY REFERENCES campaigns(cid),
  publication TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS terms (
  hash TEXT PRIMARY KEY,
  text TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS items (
  cid INTEGER NOT NULL,
  task_id TEXT NOT NULL,
  item TEXT NOT NULL,
  is_gold INTEGER NOT NULL,
  expected TEXT,                -- JSON expected answer (gold only)
  PRIMARY KEY (cid, task_id)
);
CREATE TABLE IF NOT EXISTS assignments (
  cid INTEGER NOT NULL,
  eid INTEGER NOT NULL,
  task_id TEXT NOT NULL,
  served_at INTEGER NOT NULL,   -- ms
  display_order TEXT NOT NULL,  -- JSON array of response ids
  answered INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (cid, eid, task_id)
);
CREATE TABLE IF NOT EXISTS rows (
  cid INTEGER NOT NULL,
  eid INTEGER NOT NULL,
  task_id TEXT NOT NULL,
  answer TEXT NOT NULL,         -- JSON
  nonce TEXT NOT NULL,
  sig TEXT NOT NULL,            -- base64
  answered_at INTEGER NOT NULL, -- ms
  elapsed_ms INTEGER NOT NULL,
  accepted INTEGER NOT NULL,
  reason TEXT,
  gold INTEGER NOT NULL,
  batch_seq INTEGER,
  PRIMARY KEY (cid, eid, task_id)
);
CREATE TABLE IF NOT EXISTS batches (
  cid INTEGER NOT NULL,
  eid INTEGER NOT NULL,
  batch_seq INTEGER NOT NULL,
  batch_root TEXT NOT NULL,
  submitted INTEGER NOT NULL,
  accepted INTEGER NOT NULL,
  gold INTEGER NOT NULL,
  accepted_subtree TEXT NOT NULL,
  accepted_root TEXT NOT NULL,
  receipt_sig TEXT,
  status TEXT NOT NULL,         -- awaiting_receipt | ready | proposed | accepted | rejected | disputed
  round INTEGER,
  idx INTEGER,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (cid, eid, batch_seq)
);
CREATE TABLE IF NOT EXISTS rounds (
  cid INTEGER NOT NULL,
  round INTEGER NOT NULL,
  proposed_at INTEGER NOT NULL, -- chain seconds
  propose_tx TEXT NOT NULL,
  finalize_tx TEXT,
  PRIMARY KEY (cid, round)
);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  kind TEXT NOT NULL,
  data TEXT NOT NULL
);
`;

export type Db = DatabaseSync;

export function openDb(file: string): Db {
  if (file !== ":memory:") mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
  db.exec(SCHEMA);
  const cols = db.prepare("PRAGMA table_info(campaigns)").all() as { name: string }[];
  if (!cols.some((c) => c.name === "hidden")) {
    db.exec("ALTER TABLE campaigns ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0");
  }
  return db;
}

/** Runs `fn` in a transaction. node:sqlite is synchronous, so nothing interleaves. */
export function tx<T>(db: Db, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const out = fn();
    db.exec("COMMIT");
    return out;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

export function logEvent(db: Db, kind: string, data: unknown) {
  db.prepare("INSERT INTO events (at, kind, data) VALUES (?, ?, ?)").run(Date.now(), kind, JSON.stringify(data));
}
