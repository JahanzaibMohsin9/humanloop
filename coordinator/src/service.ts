// The coordinator's logic, independent of HTTP. Trust model: the coordinator
// serves tasks and runs QA, but every row is signed by the worker's session
// key and every batch by a worker receipt the contract verifies, so it can't
// invent work or rewrite answers.
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import {
  AuditBundle,
  Declaration,
  verifyAttribution,
  BundleBatch,
  Ctx,
  GoldFile,
  answerDigest,
  answerHash,
  apiDigest,
  batchRoots,
  fromBase64,
  fromHex,
  goldCommitment,
  goldFileHash,
  itemRoot,
  jcs,
  receiptHash,
  rowLeaf,
  sha256,
  taskId,
  toHex,
  validNonce,
  verifyDigest,
} from "@humanloop/proofs";
import type { BatchInput, Chain, ChainCampaign } from "./chain.js";
import type { ChainCertificate } from "@humanloop/proofs";
import type { Config } from "./config.js";
import { Db, logEvent, tx } from "./db.js";

export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}
const bad = (code: string, msg: string) => new HttpError(400, code, msg);
const notFound = (msg: string) => new HttpError(404, "not_found", msg);

// ── Campaign spec (what a requester submits) ────────────────────────────────

export interface PreferenceItem {
  prompt: string;
  responses: { id: string; text: string }[];
}

export interface CampaignSpec {
  arbiter?: string;
  requester: string;
  title: string;
  instructions: string;
  items: PreferenceItem[];
  /** Hidden quality-check items with an objectively better response. */
  gold: { item: PreferenceItem; expected_id: string }[];
  terms_text: string;
  license_id: string;
  assignee: string;
  reward_per_task: string;
  answers_per_item: number;
  max_tasks_per_worker: number;
  min_kyc_level: number;
  duration_seconds: number;
  settlement_window: number;
  resolve_timeout: number;
  challenge_bond_bps: number;
  /** One task in `gold_every` is a gold item (0 = none). */
  gold_every: number;
}

export interface Answer {
  chosen_id: string;
  displayed_order: string[];
}

const LIMITS = { items: 500, responseText: 4000, prompt: 4000, title: 120, terms: 20_000, instructions: 4000 };

function checkItem(it: PreferenceItem, where: string) {
  if (!it || typeof it.prompt !== "string" || !it.prompt.trim() || it.prompt.length > LIMITS.prompt) throw bad("bad_item", `${where}: prompt is required (≤ ${LIMITS.prompt} chars)`);
  if (!Array.isArray(it.responses) || it.responses.length < 2 || it.responses.length > 4) throw bad("bad_item", `${where}: 2–4 responses`);
  const ids = new Set<string>();
  for (const r of it.responses) {
    if (typeof r.id !== "string" || !/^[A-Za-z0-9_-]{1,32}$/.test(r.id)) throw bad("bad_item", `${where}: response ids are 1–32 of [A-Za-z0-9_-]`);
    if (typeof r.text !== "string" || !r.text.trim() || r.text.length > LIMITS.responseText) throw bad("bad_item", `${where}: response text is required`);
    if (ids.has(r.id)) throw bad("bad_item", `${where}: duplicate response id ${r.id}`);
    ids.add(r.id);
  }
}

const int = (v: unknown, name: string, min: number, max: number): number => {
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n < min || n > max) throw bad("bad_spec", `${name} must be an integer in ${min}..${max}`);
  return n;
};

/** Normalizes a spec (defaults applied) and rejects anything malformed. */
export function normalizeSpec(raw: Partial<CampaignSpec>): CampaignSpec {
  const s = raw as CampaignSpec;
  if (typeof s.requester !== "string" || !/^me1[02-9ac-hj-np-z]{38,58}$/.test(s.requester)) throw bad("bad_spec", "requester must be an me1… address");
  if (typeof s.title !== "string" || !s.title.trim() || s.title.length > LIMITS.title) throw bad("bad_spec", "title is required");
  if (typeof s.terms_text !== "string" || s.terms_text.trim().length < 20 || s.terms_text.length > LIMITS.terms) throw bad("bad_spec", "terms_text is required");
  if (!Array.isArray(s.items) || s.items.length < 1 || s.items.length > LIMITS.items) throw bad("bad_spec", `1–${LIMITS.items} items`);
  s.items.forEach((it, i) => checkItem(it, `item ${i + 1}`));
  const gold = Array.isArray(s.gold) ? s.gold : [];
  gold.forEach((g, i) => {
    checkItem(g.item, `gold ${i + 1}`);
    if (!g.item.responses.some((r) => r.id === g.expected_id)) throw bad("bad_spec", `gold ${i + 1}: expected_id is not one of its responses`);
  });
  const reward = String(s.reward_per_task ?? "");
  if (!/^[1-9][0-9]{0,15}$/.test(reward)) throw bad("bad_spec", "reward_per_task must be a positive integer (umec)");
  return {
    requester: s.requester,
    ...(s.arbiter !== undefined ? { arbiter: s.arbiter } : {}),
    title: s.title.trim(),
    instructions: String(s.instructions ?? "").slice(0, LIMITS.instructions),
    items: s.items,
    gold,
    terms_text: s.terms_text,
    license_id: String(s.license_id ?? "CC-BY-4.0").slice(0, 64),
    assignee: String(s.assignee ?? "").slice(0, 128) || "the requester",
    reward_per_task: reward,
    answers_per_item: int(s.answers_per_item ?? 3, "answers_per_item", 1, 50),
    max_tasks_per_worker: int(s.max_tasks_per_worker ?? 50, "max_tasks_per_worker", 1, 10_000),
    min_kyc_level: int(s.min_kyc_level ?? 2, "min_kyc_level", 1, 2),
    duration_seconds: int(s.duration_seconds ?? 7 * 86_400, "duration_seconds", 600, 90 * 86_400),
    settlement_window: int(s.settlement_window ?? 3_600, "settlement_window", 60, 7 * 86_400),
    resolve_timeout: int(s.resolve_timeout ?? 86_400, "resolve_timeout", 60, 30 * 86_400),
    // At least 5% of the challenged value: a challenge holds up a worker's pay, so it can't be free.
    challenge_bond_bps: int(s.challenge_bond_bps ?? 1_000, "challenge_bond_bps", 500, 10_000),
    gold_every: gold.length ? int(s.gold_every ?? 10, "gold_every", 2, 100) : 0,
  };
}

/** Paid task slots: every item × answers, plus room for the gold checks. */
export function maxTasks(spec: CampaignSpec): number {
  const real = spec.items.length * spec.answers_per_item;
  return real + (spec.gold_every ? Math.ceil(real / (spec.gold_every - 1)) : 0);
}

function shuffle<T>(xs: T[]): T[] {
  const a = xs.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomBytes(4).readUInt32BE(0) % (i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const nowS = () => Math.floor(Date.now() / 1000);

// ── Service ─────────────────────────────────────────────────────────────────

type Row = {
  cid: number;
  eid: number;
  task_id: string;
  answer: string;
  nonce: string;
  sig: string;
  answered_at: number;
  elapsed_ms: number;
  accepted: number;
  reason: string | null;
  gold: number;
  batch_seq: number | null;
};

type BatchRowDb = {
  cid: number;
  eid: number;
  batch_seq: number;
  batch_root: string;
  submitted: number;
  accepted: number;
  gold: number;
  accepted_subtree: string;
  accepted_root: string;
  receipt_sig: string | null;
  status: string;
  round: number | null;
  idx: number | null;
  created_at: number;
};

export class Coordinator {
  readonly ctx: Ctx;
  private sessionKeys = new Map<string, { pk: Uint8Array; did: string; address: string }>();

  constructor(
    readonly db: Db,
    readonly chain: Chain,
    readonly cfg: Pick<Config, "publicUrl" | "batchSize" | "timeFloorMs" | "assignmentTtlSeconds" | "nullifierSecret" | "denom">,
  ) {
    this.ctx = chain.ctx;
  }

  // ── Requester: drafts and registration ──────────────────────────────────

  async createDraft(raw: Partial<CampaignSpec>) {
    const spec = normalizeSpec(raw);
    const cfg = await this.chain.config();
    if (spec.arbiter !== undefined && !cfg.arbiters.includes(spec.arbiter)) throw bad("bad_spec", "Choose a contract-approved arbiter.");
    const items = spec.items.map((item) => ({ item, id: toHex(taskId(item)) }));
    const gold = spec.gold.map((g) => ({ item: g.item, id: toHex(taskId(g.item)), expected: { chosen_id: g.expected_id } }));
    const all = [...items, ...gold];
    if (new Set(all.map((x) => x.id)).size !== all.length) throw bad("bad_spec", "two items are identical");
    const goldFile: GoldFile = { items: gold.map((g) => ({ task_id: g.id, expected: g.expected })).sort((a, b) => (a.task_id < b.task_id ? -1 : 1)) };
    const salt = randomBytes(16);
    const fileHash = goldFileHash(goldFile);
    const termsHash = toHex(sha256(spec.terms_text));
    const root = toHex(itemRoot(all.map((x) => fromHex(x.id))));
    const id = randomUUID();
    const requesterToken = toHex(randomBytes(24));
    const tasks = maxTasks(spec);
    const now = nowS();
    const proposalGrace = Math.max(600, spec.settlement_window);
    const timing = {
      deadline: now + spec.duration_seconds,
      proposal_grace: proposalGrace,
      settlement_window: spec.settlement_window,
      resolve_timeout: spec.resolve_timeout,
      grace: proposalGrace + spec.settlement_window + spec.resolve_timeout + 3_600,
    };
    const msg = {
      create_campaign: {
        campaign: {
          ...(spec.arbiter ? { arbiter: spec.arbiter } : {}),
          task_type: "preference",
          title: spec.title,
          item_root: root,
          spec_uri: `${this.cfg.publicUrl}/api/drafts/${id}/spec`,
          terms_hash: termsHash,
          terms_uri: `${this.cfg.publicUrl}/api/terms/${termsHash}`,
          license_id: spec.license_id,
          assignee: spec.assignee,
          reward_per_task: spec.reward_per_task,
          max_tasks: tasks,
          max_tasks_per_worker: Math.min(spec.max_tasks_per_worker, tasks),
          min_kyc_level: spec.min_kyc_level,
          timing,
          challenge_bond_bps: spec.challenge_bond_bps,
          gold_commitment: toHex(goldCommitment(salt, fileHash)),
        },
      },
    };
    const base = BigInt(spec.reward_per_task) * BigInt(tasks);
    const funds = base + (base * BigInt(cfg.fee_bps)) / 10_000n;
    if (funds > BigInt(cfg.max_escrow_per_campaign)) throw bad("over_cap", `this campaign needs ${funds} umec; the testnet cap is ${cfg.max_escrow_per_campaign}`);
    tx(this.db, () => {
      this.db
        .prepare(
          "INSERT INTO drafts (id, created_at, spec, gold_salt, gold_file, gold_file_hash, item_root, terms_hash, msg, funds) VALUES (?,?,?,?,?,?,?,?,?,?)",
        )
        .run(id, Date.now(), JSON.stringify({ ...spec, requester_token_hash: toHex(sha256(requesterToken)) }), toHex(salt), JSON.stringify(goldFile), toHex(fileHash), root, termsHash, JSON.stringify(msg), funds.toString());
      this.db.prepare("INSERT OR IGNORE INTO terms (hash, text) VALUES (?, ?)").run(termsHash, spec.terms_text);
    });
    return {
      draft_id: id,
      requester_token: requesterToken,
      contract: this.ctx.contract,
      msg,
      funds: [{ denom: this.cfg.denom, amount: funds.toString() }],
      max_tasks: tasks,
    };
  }

  /** Public part of a draft's spec (no gold). */
  draftSpec(id: string) {
    const d = this.db.prepare("SELECT spec FROM drafts WHERE id = ?").get(id) as { spec: string } | undefined;
    if (!d) throw notFound("no such draft");
    const s = JSON.parse(d.spec) as CampaignSpec;
    return { title: s.title, instructions: s.instructions, task_type: "preference", license_id: s.license_id, assignee: s.assignee, answers_per_item: s.answers_per_item, items: s.items.length };
  }

  terms(hash: string) {
    const t = this.db.prepare("SELECT text FROM terms WHERE hash = ?").get(hash) as { text: string } | undefined;
    if (!t) throw notFound("unknown terms");
    return t.text;
  }

  /** Links a draft to the campaign its create tx made, after checking the chain matches. */
  async registerCampaign(draftId: string, txHash: string) {
    const d = this.db.prepare("SELECT * FROM drafts WHERE id = ?").get(draftId) as any;
    if (!d) throw notFound("no such draft");
    if (d.cid != null) return { cid: d.cid as number };
    const t = await this.chain.tx(txHash);
    if (!t) throw new HttpError(409, "tx_not_found", "the transaction is not on chain yet; try again in a few seconds");
    if (t.code !== 0) throw bad("tx_failed", `the transaction failed (code ${t.code})`);
    if (t.wasm.action !== "create_campaign" || t.wasm._contract_address !== this.ctx.contract) throw bad("wrong_tx", "not a create_campaign on this contract");
    const cid = Number(t.wasm.cid);
    const c = await this.chain.campaign(cid);
    if (!c) throw notFound(`campaign ${cid} not found`);
    const spec = JSON.parse(d.spec) as CampaignSpec;
    if (spec.arbiter && c.arbiter !== spec.arbiter) throw bad("mismatch", "Arbiter does not match this draft");
    if (c.item_root !== d.item_root || c.terms_hash !== d.terms_hash) throw bad("mismatch", "the on-chain campaign does not match this draft");
    const gc = toHex(goldCommitment(fromHex(d.gold_salt), fromHex(d.gold_file_hash)));
    if (c.gold_commitment !== gc) throw bad("mismatch", "gold commitment does not match this draft");
    tx(this.db, () => {
      this.db.prepare("UPDATE drafts SET cid = ? WHERE id = ?").run(cid, draftId);
      this.db
        .prepare("INSERT INTO campaigns (cid, draft_id, requester, answers_per_item, gold_every, registered_at) VALUES (?,?,?,?,?,?)")
        .run(cid, draftId, c.requester, spec.answers_per_item, spec.gold_every, Date.now());
      const ins = this.db.prepare("INSERT INTO items (cid, task_id, item, is_gold, expected) VALUES (?,?,?,?,?)");
      for (const item of spec.items) ins.run(cid, toHex(taskId(item)), JSON.stringify(item), 0, null);
      for (const g of spec.gold) ins.run(cid, toHex(taskId(g.item)), JSON.stringify(g.item), 1, JSON.stringify({ chosen_id: g.expected_id }));
      logEvent(this.db, "campaign_registered", { cid, draftId, txHash });
    });
    return { cid };
  }

  private campaignRow(cid: number) {
    const c = this.db.prepare("SELECT * FROM campaigns WHERE cid = ?").get(cid) as
      | { cid: number; draft_id: string; requester: string; answers_per_item: number; gold_every: number }
      | undefined;
    if (!c) throw notFound(`campaign ${cid} is not run by this coordinator`);
    return c;
  }

  private spec(cid: number): CampaignSpec & { requester_token_hash: string } {
    const c = this.campaignRow(cid);
    return JSON.parse((this.db.prepare("SELECT spec FROM drafts WHERE id = ?").get(c.draft_id) as { spec: string }).spec);
  }

  requireRequester(cid: number, token: string | undefined) {
    if (!token || toHex(sha256(token)) !== this.spec(cid).requester_token_hash) throw new HttpError(403, "forbidden", "requester token required");
  }

  async listCampaigns() {
    const rows = this.db.prepare("SELECT cid FROM campaigns WHERE hidden = 0 ORDER BY cid DESC").all() as { cid: number }[];
    // Read in parallel, a few at a time, so the home page stays quick as campaigns accumulate.
    const found: (ChainCampaign | null)[] = new Array(rows.length).fill(null);
    for (let i = 0; i < rows.length; i += 8)
      await Promise.all(rows.slice(i, i + 8).map(async ({ cid }, j) => (found[i + j] = await this.chain.campaign(cid))));
    return rows.flatMap(({ cid }, i) => (found[i] ? [this.publicCampaign(cid, found[i]!)] : []));
  }

  async campaign(cid: number) {
    const c = await this.chain.campaign(cid);
    if (!c) throw notFound(`campaign ${cid} not found on chain`);
    return this.publicCampaign(cid, c);
  }

  private publicCampaign(cid: number, c: ChainCampaign) {
    const spec = this.spec(cid);
    const counts = this.db
      .prepare("SELECT COUNT(*) AS rows, COUNT(DISTINCT eid) AS workers FROM rows WHERE cid = ?")
      .get(cid) as { rows: number; workers: number };
    return {
      cid,
      title: c.title,
      instructions: spec.instructions,
      requester: c.requester,
      arbiter: c.arbiter ?? null,
      status: c.status,
      reward_per_task: c.reward_per_task,
      max_tasks: c.max_tasks,
      max_tasks_per_worker: c.max_tasks_per_worker,
      min_kyc_level: c.min_kyc_level,
      deadline: c.timing.deadline,
      proposal_grace: c.timing.proposal_grace,
      settlement_window: c.timing.settlement_window,
      resolve_timeout: c.timing.resolve_timeout,
      grace: c.timing.grace,
      challenge_bond_bps: c.challenge_bond_bps,
      terms_hash: c.terms_hash,
      terms_text: spec.terms_text,
      license_id: spec.license_id,
      assignee: spec.assignee,
      items: spec.items.length,
      answers_per_item: spec.answers_per_item,
      ledger: c.ledger,
      stats: c.stats,
      n_enrollments: c.n_enrollments,
      n_rounds: c.n_rounds,
      dataset_roots: c.dataset_roots,
      coordinator: { rows: counts.rows, workers: counts.workers },
    };
  }

  // ── Worker authentication ───────────────────────────────────────────────

  /** Checks a session-key signature over (method, path, cid, eid, ts). */
  async authenticate(a: { method: string; path: string; cid: number; eid: number; ts: number; sig: string }) {
    if (Math.abs(nowS() - a.ts) > 300) throw new HttpError(401, "stale_auth", "request timestamp is too far from now");
    const enrollment = await this.enrollment(a.cid, a.eid);
    const digest = apiDigest(this.ctx, { method: a.method, path: a.path, cid: a.cid, enrollmentId: a.eid, ts: a.ts });
    let sig: Uint8Array;
    try {
      sig = fromBase64(a.sig);
    } catch {
      throw new HttpError(401, "bad_auth", "bad signature encoding");
    }
    if (!verifyDigest(enrollment.pk, digest, sig)) throw new HttpError(401, "bad_auth", "the session signature does not verify");
    return enrollment;
  }

  private async enrollment(cid: number, eid: number) {
    const key = `${cid}:${eid}`;
    let e = this.sessionKeys.get(key);
    if (!e) {
      const onchain = await this.chain.enrollmentById(cid, eid);
      if (!onchain) throw new HttpError(401, "not_enrolled", `no enrollment ${eid} in campaign ${cid}`);
      e = { pk: fromBase64(onchain.session_pubkey), did: onchain.did, address: onchain.address };
      this.sessionKeys.set(key, e);
    }
    return e;
  }

  // ── Worker: tasks and answers ───────────────────────────────────────────

  async nextTask(cid: number, eid: number) {
    this.campaignRow(cid);
    const c = await this.chain.campaign(cid);
    if (!c || c.status !== "open") return { kind: "closed" as const };
    if (nowS() > c.timing.deadline) return { kind: "closed" as const };
    const waiting = this.awaitingBatch(cid, eid);
    if (waiting) return { kind: "receipt_needed" as const, batch_seq: waiting.batch_seq };

    const ttlMs = this.cfg.assignmentTtlSeconds * 1000;
    const open = this.db
      .prepare("SELECT task_id, display_order, served_at FROM assignments WHERE cid = ? AND eid = ? AND answered = 0 AND served_at > ?")
      .get(cid, eid, Date.now() - ttlMs) as { task_id: string; display_order: string; served_at: number } | undefined;
    if (open) return this.taskView(cid, open.task_id, JSON.parse(open.display_order));

    const pick = tx(this.db, () => {
      const mine = this.db.prepare("SELECT COUNT(*) AS n FROM rows WHERE cid = ? AND eid = ?").get(cid, eid) as { n: number };
      if (mine.n >= c.max_tasks_per_worker) return null;
      const used = this.db
        .prepare(
          `SELECT (SELECT COUNT(*) FROM rows WHERE cid = ?) +
                  (SELECT COUNT(*) FROM assignments WHERE cid = ? AND answered = 0 AND served_at > ?) AS n`,
        )
        .get(cid, cid, Date.now() - ttlMs) as { n: number };
      if (used.n >= c.max_tasks) return null;

      const row = this.campaignRow(cid);
      const wantGold = row.gold_every > 0 && mine.n % row.gold_every === this.goldSlot(cid, eid, Math.floor(mine.n / row.gold_every), row.gold_every);
      const seen = `SELECT task_id FROM assignments WHERE cid = ? AND eid = ?`;
      let candidates: { task_id: string }[] = [];
      if (wantGold) {
        candidates = this.db.prepare(`SELECT task_id FROM items WHERE cid = ? AND is_gold = 1 AND task_id NOT IN (${seen})`).all(cid, cid, eid) as any;
      }
      if (!candidates.length) {
        // Real items this worker hasn't seen, least-answered first.
        const rowsByItem = this.db
          .prepare(
            `SELECT i.task_id,
                    (SELECT COUNT(*) FROM rows r WHERE r.cid = i.cid AND r.task_id = i.task_id) +
                    (SELECT COUNT(*) FROM assignments a WHERE a.cid = i.cid AND a.task_id = i.task_id AND a.answered = 0 AND a.served_at > ?) AS n
             FROM items i WHERE i.cid = ? AND i.is_gold = 0 AND i.task_id NOT IN (${seen})`,
          )
          .all(Date.now() - ttlMs, cid, cid, eid) as { task_id: string; n: number }[];
        const open = rowsByItem.filter((r) => r.n < row.answers_per_item);
        if (open.length) {
          const least = Math.min(...open.map((r) => r.n));
          candidates = open.filter((r) => r.n === least);
        }
      }
      if (!candidates.length && !wantGold) {
        // No real items left for this worker: still serve gold they haven't seen.
        candidates = this.db.prepare(`SELECT task_id FROM items WHERE cid = ? AND is_gold = 1 AND task_id NOT IN (${seen})`).all(cid, cid, eid) as any;
      }
      if (!candidates.length) return null;
      const choice = candidates[randomBytes(4).readUInt32BE(0) % candidates.length].task_id;
      const item = JSON.parse((this.db.prepare("SELECT item FROM items WHERE cid = ? AND task_id = ?").get(cid, choice) as { item: string }).item) as PreferenceItem;
      const order = shuffle(item.responses.map((r) => r.id));
      this.db
        .prepare("INSERT OR REPLACE INTO assignments (cid, eid, task_id, served_at, display_order, answered) VALUES (?,?,?,?,?,0)")
        .run(cid, eid, choice, Date.now(), JSON.stringify(order));
      return { task_id: choice, order };
    });
    if (!pick) {
      // Nothing left for this worker: wrap up whatever is unbatched.
      const b = this.makeBatch(cid, eid, await this.enrollment(cid, eid));
      return b ? { kind: "receipt_needed" as const, batch_seq: b } : { kind: "done" as const };
    }
    return this.taskView(cid, pick.task_id, pick.order);
  }

  /**
   * Which task in a block of `every` is the hidden gold one, for this worker. Keyed by a
   * server secret, so a worker can't predict it or tell other workers where gold falls.
   */
  private goldSlot(cid: number, eid: number, block: number, every: number) {
    return createHmac("sha256", this.cfg.nullifierSecret).update(`gold-slot:${cid}:${eid}:${block}`).digest().readUInt32BE(0) % every;
  }

  private taskView(cid: number, task_id: string, order: string[]) {
    const item = JSON.parse((this.db.prepare("SELECT item FROM items WHERE cid = ? AND task_id = ?").get(cid, task_id) as { item: string }).item) as PreferenceItem;
    const byId = new Map(item.responses.map((r) => [r.id, r]));
    // `item` lets the worker's browser check the task id itself.
    return { kind: "task" as const, task_id, item, responses: order.map((id) => byId.get(id)!), display_order: order };
  }

  async submitAnswer(cid: number, eid: number, body: { task_id: string; answer: Answer; nonce: string; sig: string }) {
    const e = await this.enrollment(cid, eid);
    const a = this.db
      .prepare("SELECT served_at, display_order, answered FROM assignments WHERE cid = ? AND eid = ? AND task_id = ?")
      .get(cid, eid, body.task_id) as { served_at: number; display_order: string; answered: number } | undefined;
    if (!a) throw bad("not_assigned", "this task was not served to you");
    if (a.answered) throw new HttpError(409, "already_answered", "already answered");
    const item = this.db.prepare("SELECT item, is_gold, expected FROM items WHERE cid = ? AND task_id = ?").get(cid, body.task_id) as {
      item: string;
      is_gold: number;
      expected: string | null;
    };
    const parsed = JSON.parse(item.item) as PreferenceItem;
    const ans = body.answer;
    const keys = Object.keys(ans ?? {}).sort().join(",");
    if (keys !== "chosen_id,displayed_order") throw bad("bad_answer", "answer must be {chosen_id, displayed_order}");
    if (!parsed.responses.some((r) => r.id === ans.chosen_id)) throw bad("bad_answer", "chosen_id is not a response of this task");
    if (jcs(ans.displayed_order) !== a.display_order) throw bad("bad_answer", "displayed_order must be the order you were shown");
    if (!validNonce(body.nonce)) throw bad("bad_answer", "nonce must be 8–64 of [A-Za-z0-9_-]");
    const digest = answerDigest(this.ctx, { cid, enrollmentId: eid, taskId: fromHex(body.task_id), answerHash: answerHash(ans), nonce: body.nonce });
    let sig: Uint8Array;
    try {
      sig = fromBase64(body.sig);
    } catch {
      throw bad("bad_signature", "bad signature encoding");
    }
    if (!verifyDigest(e.pk, digest, sig)) throw bad("bad_signature", "the answer signature does not verify against your session key");

    const elapsed = Date.now() - a.served_at;
    let accepted = 1;
    let reason: string | null = null;
    if (item.is_gold && JSON.parse(item.expected!).chosen_id !== ans.chosen_id) {
      accepted = 0;
      reason = "quality_check_failed";
    } else if (elapsed < this.cfg.timeFloorMs) {
      accepted = 0;
      reason = "too_fast";
    }
    tx(this.db, () => {
      this.db
        .prepare(
          "INSERT INTO rows (cid, eid, task_id, answer, nonce, sig, answered_at, elapsed_ms, accepted, reason, gold, batch_seq) VALUES (?,?,?,?,?,?,?,?,?,?,?,NULL)",
        )
        .run(cid, eid, body.task_id, jcs(ans), body.nonce, body.sig, Date.now(), elapsed, accepted, reason, item.is_gold);
      this.db.prepare("UPDATE assignments SET answered = 1 WHERE cid = ? AND eid = ? AND task_id = ?").run(cid, eid, body.task_id);
    });
    const unbatched = this.db.prepare("SELECT COUNT(*) AS n FROM rows WHERE cid = ? AND eid = ? AND batch_seq IS NULL").get(cid, eid) as { n: number };
    let batch_seq: number | null = null;
    if (unbatched.n >= this.cfg.batchSize) batch_seq = this.makeBatch(cid, eid, e);
    return { ok: true, batch_seq };
  }

  /** "I'm done for now": batch whatever is unbatched so it can be paid. */
  async finishBatch(cid: number, eid: number) {
    const waiting = this.awaitingBatch(cid, eid);
    if (waiting) return { batch_seq: waiting.batch_seq };
    return { batch_seq: this.makeBatch(cid, eid, await this.enrollment(cid, eid)) };
  }

  private skippedGold(cid: number, eid: number) {
    return (
      this.db
        .prepare(
          `SELECT COUNT(*) AS n FROM assignments a JOIN items i ON i.cid = a.cid AND i.task_id = a.task_id
           WHERE a.cid = ? AND a.eid = ? AND a.answered = 0 AND i.is_gold = 1 AND a.served_at <= ?`,
        )
        .get(cid, eid, Date.now() - this.cfg.assignmentTtlSeconds * 1000) as { n: number }
    ).n;
  }

  private awaitingBatch(cid: number, eid: number) {
    return this.db.prepare("SELECT * FROM batches WHERE cid = ? AND eid = ? AND status = 'awaiting_receipt'").get(cid, eid) as BatchRowDb | undefined;
  }

  /** Seals the unbatched rows into the next batch. Worker-level QA happens here. */
  private makeBatch(cid: number, eid: number, e: { pk: Uint8Array }): number | null {
    return tx(this.db, () => {
      const rows = this.db.prepare("SELECT * FROM rows WHERE cid = ? AND eid = ? AND batch_seq IS NULL").all(cid, eid) as Row[];
      if (!rows.length) return null;
      // A worker who fails most gold checks has the whole batch rejected.
      const g = this.db
        .prepare("SELECT COUNT(*) AS n, SUM(CASE WHEN reason = 'quality_check_failed' THEN 0 ELSE 1 END) AS ok FROM rows WHERE cid = ? AND eid = ? AND gold = 1")
        .get(cid, eid) as { n: number; ok: number | null };
      // A gold task left to expire counts as a miss: skipping checks doesn't help.
      const skipped = this.skippedGold(cid, eid);
      const goldSeen = g.n + skipped;
      if (goldSeen >= 2 && (g.ok ?? 0) / goldSeen < 0.5) {
        for (const r of rows) if (r.accepted) {
          r.accepted = 0;
          r.reason = "low_gold_accuracy";
        }
      }
      const last = this.db.prepare("SELECT MAX(batch_seq) AS s FROM batches WHERE cid = ? AND eid = ?").get(cid, eid) as { s: number | null };
      const seq = (last.s ?? 0) + 1;
      const roots = batchRoots(
        rows.map((r) => ({
          taskId: fromHex(r.task_id),
          leaf: rowLeaf({ cid, taskId: fromHex(r.task_id), answerHash: answerHash(JSON.parse(r.answer)), sessionPubkey: e.pk, sig: fromBase64(r.sig) }),
          accepted: !!r.accepted,
          gold: !!r.gold,
        })),
      );
      const upd = this.db.prepare("UPDATE rows SET batch_seq = ?, accepted = ?, reason = ? WHERE cid = ? AND eid = ? AND task_id = ?");
      for (const r of rows) upd.run(seq, r.accepted, r.reason, cid, eid, r.task_id);
      this.db
        .prepare(
          "INSERT INTO batches (cid, eid, batch_seq, batch_root, submitted, accepted, gold, accepted_subtree, accepted_root, receipt_sig, status, round, idx, created_at) VALUES (?,?,?,?,?,?,?,?,?,NULL,'awaiting_receipt',NULL,NULL,?)",
        )
        .run(cid, eid, seq, toHex(roots.batchRoot), roots.submittedCount, roots.acceptedCount, roots.goldCount, toHex(roots.acceptedSubtree), toHex(roots.acceptedRoot), Date.now());
      return seq;
    });
  }

  /** The batch the worker must confirm, with every row so their browser can recompute the root. */
  batchForReceipt(cid: number, eid: number, seq: number) {
    const b = this.db.prepare("SELECT * FROM batches WHERE cid = ? AND eid = ? AND batch_seq = ?").get(cid, eid, seq) as BatchRowDb | undefined;
    if (!b) throw notFound("no such batch");
    const rows = this.db.prepare("SELECT task_id, answer, nonce, sig FROM rows WHERE cid = ? AND eid = ? AND batch_seq = ? ORDER BY task_id").all(cid, eid, seq) as any[];
    return {
      batch_seq: seq,
      status: b.status,
      batch_root: b.batch_root,
      submitted_count: b.submitted,
      rows: rows.map((r) => ({ task_id: r.task_id, answer: JSON.parse(r.answer), nonce: r.nonce, sig: r.sig })),
    };
  }

  async submitReceipt(cid: number, eid: number, seq: number, sigB64: string) {
    const e = await this.enrollment(cid, eid);
    const b = this.db.prepare("SELECT * FROM batches WHERE cid = ? AND eid = ? AND batch_seq = ?").get(cid, eid, seq) as BatchRowDb | undefined;
    if (!b) throw notFound("no such batch");
    if (b.status !== "awaiting_receipt") throw new HttpError(409, "already_confirmed", "this batch is already confirmed");
    const h = receiptHash(this.ctx, { cid, enrollmentId: eid, batchSeq: seq, batchRoot: fromHex(b.batch_root), submittedCount: b.submitted });
    if (!verifyDigest(e.pk, h, fromBase64(sigB64))) throw bad("bad_signature", "the receipt signature does not verify");
    this.db.prepare("UPDATE batches SET receipt_sig = ?, status = 'ready' WHERE cid = ? AND eid = ? AND batch_seq = ?").run(sigB64, cid, eid, seq);
    return { ok: true };
  }

  /** What the worker sees about their own work. */
  async workerStatus(cid: number, eid: number) {
    const e = await this.enrollment(cid, eid);
    const batches = this.db.prepare("SELECT * FROM batches WHERE cid = ? AND eid = ? ORDER BY batch_seq").all(cid, eid) as BatchRowDb[];
    const rows = this.db.prepare("SELECT batch_seq, task_id, accepted, reason FROM rows WHERE cid = ? AND eid = ?").all(cid, eid) as any[];
    const c = await this.chain.campaign(cid);
    return {
      enrollment_id: eid,
      did: e.did,
      address: e.address,
      answered: rows.length,
      unbatched: rows.filter((r) => r.batch_seq == null).length,
      reward_per_task: c?.reward_per_task,
      batches: batches.map((b) => ({
        batch_seq: b.batch_seq,
        status: b.status,
        submitted: b.submitted,
        accepted: b.accepted,
        round: b.round,
        // Which tasks were hidden gold stays secret until the close, so it can't be shared.
        rejected: rows
          .filter((r) => r.batch_seq === b.batch_seq && !r.accepted)
          .map((r) => ({ task_id: r.reason === "quality_check_failed" && c?.status === "open" ? null : r.task_id, reason: r.reason })),
      })),
    };
  }

  // ── Rounds ──────────────────────────────────────────────────────────────

  /** One pass of the round loop: propose ready batches, finalize due rounds, sync statuses. */
  async tick() {
    const log: string[] = [];
    const cids = (this.db.prepare("SELECT cid FROM campaigns").all() as { cid: number }[]).map((r) => r.cid);
    for (const cid of cids) {
      try {
        await this.tickCampaign(cid, log);
      } catch (e) {
        log.push(`campaign ${cid}: ${String((e as Error).message ?? e)}`);
        logEvent(this.db, "tick_error", { cid, error: String(e) });
      }
    }
    return log;
  }

  private async tickCampaign(cid: number, log: string[]) {
    const c = await this.chain.campaign(cid);
    if (!c || c.status !== "open") return;
    const now = await this.chain.now();
    await this.adoptRounds(cid, c.n_rounds, log);

    // Finalize rounds whose window has passed.
    const open = this.db.prepare("SELECT * FROM rounds WHERE cid = ? AND finalize_tx IS NULL").all(cid) as any[];
    for (const r of open) {
      if (now < r.proposed_at + c.timing.settlement_window) continue;
      const onchain = await this.chain.round(cid, r.round);
      if (onchain?.status === "proposed") {
        const { txHash } = await this.chain.finalizeRound(cid, r.round);
        log.push(`campaign ${cid}: finalized round ${r.round} (${txHash})`);
        this.db.prepare("UPDATE rounds SET finalize_tx = ? WHERE cid = ? AND round = ?").run(txHash, cid, r.round);
      } else {
        this.db.prepare("UPDATE rounds SET finalize_tx = ? WHERE cid = ? AND round = ?").run("by-someone-else", cid, r.round);
      }
    }
    await this.syncStatuses(cid);

    // Propose ready batches while proposals are open and escrow covers them.
    if (now > c.timing.deadline + c.timing.proposal_grace) return;
    const ready = this.db.prepare("SELECT * FROM batches WHERE cid = ? AND status = 'ready' ORDER BY created_at LIMIT 50").all(cid) as BatchRowDb[];
    if (!ready.length) return;
    let available = BigInt(c.ledger.escrow_available);
    const reward = BigInt(c.reward_per_task);
    const chosen: BatchRowDb[] = [];
    for (const b of ready) {
      const value = reward * BigInt(b.accepted);
      if (value > available) break;
      available -= value;
      chosen.push(b);
    }
    if (!chosen.length) {
      log.push(`campaign ${cid}: escrow exhausted`);
      return;
    }
    const input: BatchInput[] = chosen.map((b) => ({
      enrollment_id: b.eid,
      batch_seq: b.batch_seq,
      batch_root: b.batch_root,
      submitted_count: b.submitted,
      accepted_count: b.accepted,
      gold_count: b.gold,
      accepted_subtree: b.accepted_subtree,
      receipt_sig: b.receipt_sig!,
    }));
    const { round, txHash } = await this.chain.proposeRound(cid, input);
    const onchain = await this.chain.round(cid, round);
    tx(this.db, () => {
      this.db.prepare("INSERT INTO rounds (cid, round, proposed_at, propose_tx, finalize_tx) VALUES (?,?,?,?,NULL)").run(cid, round, onchain?.proposed_at ?? now, txHash);
      const upd = this.db.prepare("UPDATE batches SET status = 'proposed', round = ?, idx = ? WHERE cid = ? AND eid = ? AND batch_seq = ?");
      chosen.forEach((b, i) => upd.run(round, i, cid, b.eid, b.batch_seq));
    });
    log.push(`campaign ${cid}: proposed round ${round} with ${chosen.length} batches (${txHash})`);
  }

  /**
   * A propose tx can land on chain even when broadcasting reported an error (a timeout,
   * a node restart). Rounds the chain has but the database doesn't are adopted here, so
   * their batches aren't proposed twice and the audit bundle still covers them.
   */
  async adoptRounds(cid: number, chainRounds: number, log: string[] = []) {
    const known = (this.db.prepare("SELECT MAX(round) AS r FROM rounds WHERE cid = ?").get(cid) as { r: number | null }).r ?? 0;
    for (let round = known + 1; round <= chainRounds; round++) {
      const r = await this.chain.round(cid, round);
      if (!r) continue;
      tx(this.db, () => {
        this.db
          .prepare("INSERT OR IGNORE INTO rounds (cid, round, proposed_at, propose_tx, finalize_tx) VALUES (?,?,?,?,?)")
          .run(cid, round, r.proposed_at, "recovered-from-chain", r.status === "proposed" ? null : "by-someone-else");
        const upd = this.db.prepare("UPDATE batches SET status = 'proposed', round = ?, idx = ? WHERE cid = ? AND eid = ? AND batch_seq = ?");
        r.batches.forEach((b, i) => upd.run(round, i, cid, b.enrollment_id, b.batch_seq));
      });
      log.push(`campaign ${cid}: adopted round ${round} from the chain (${r.batches.length} batches)`);
    }
  }

  /** Copies on-chain batch statuses (accepted, disputed, rejected) into the local table. */
  async syncStatuses(cid: number) {
    const rounds = this.db
      .prepare("SELECT DISTINCT round FROM batches WHERE cid = ? AND round IS NOT NULL AND status IN ('proposed', 'disputed')")
      .all(cid) as { round: number }[];
    for (const { round } of rounds) {
      const r = await this.chain.round(cid, round);
      if (!r) continue;
      const upd = this.db.prepare("UPDATE batches SET status = ? WHERE cid = ? AND round = ? AND idx = ?");
      r.batches.forEach((b, i) => upd.run(b.status === "pending" ? "proposed" : b.status, cid, round, i));
    }
  }

  // ── Requester: review and close ─────────────────────────────────────────

  /** Pending and settled batches with their rows and QA signals. */
  async review(cid: number) {
    return this.buildReview(cid, false);
  }

  /** Disputed batches only, with gold flags masked so an independent arbiter can rule without leaking gold items. */
  async disputes(cid: number) {
    return this.buildReview(cid, true);
  }

  private async buildReview(cid: number, disputedOnly: boolean) {
    this.campaignRow(cid);
    await this.syncStatuses(cid);
    const batches = (this.db.prepare("SELECT * FROM batches WHERE cid = ? AND round IS NOT NULL ORDER BY round, idx").all(cid) as BatchRowDb[]).filter(
      (b) => !disputedOnly || b.status === "disputed",
    );
    if (!batches.length) return [];
    const onchainRounds = new Map((await this.chain.rounds(cid)).map((r) => [r.round, r]));
    const items = new Map(
      (this.db.prepare("SELECT task_id, item, is_gold FROM items WHERE cid = ?").all(cid) as any[]).map((i) => [i.task_id, { item: JSON.parse(i.item) as PreferenceItem, gold: !!i.is_gold }]),
    );
    const allRows = this.db.prepare("SELECT * FROM rows WHERE cid = ? AND batch_seq IS NOT NULL").all(cid) as Row[];
    // Majority choice per item over accepted rows.
    const votes = new Map<string, Map<string, number>>();
    for (const r of allRows) {
      if (!r.accepted || r.gold) continue;
      const m = votes.get(r.task_id) ?? new Map();
      const ch = (JSON.parse(r.answer) as Answer).chosen_id;
      m.set(ch, (m.get(ch) ?? 0) + 1);
      votes.set(r.task_id, m);
    }
    const majority = (tid: string) => {
      const m = votes.get(tid);
      if (!m) return null;
      const top = [...m.entries()].sort((a, b) => b[1] - a[1]);
      return top.length > 1 && top[0][1] === top[1][1] ? null : top[0][0];
    };
    return batches.map((b) => {
      const rows = allRows.filter((r) => r.eid === b.eid && r.batch_seq === b.batch_seq).sort((x, y) => (x.task_id < y.task_id ? -1 : 1));
      const golds = rows.filter((r) => r.gold);
      const agreeable = rows.filter((r) => r.accepted && !r.gold && majority(r.task_id) != null);
      const times = rows.map((r) => r.elapsed_ms).sort((x, y) => x - y);
      const challenge = onchainRounds.get(b.round!)?.batches[b.idx!]?.challenge ?? null;
      return {
        round: b.round,
        index: b.idx,
        enrollment_id: b.eid,
        batch_seq: b.batch_seq,
        status: b.status,
        submitted: b.submitted,
        accepted: b.accepted,
        challenge,
        signals: {
          gold_hit_rate: disputedOnly ? null : golds.length ? golds.filter((r) => r.reason !== "quality_check_failed").length / golds.length : null,
          median_ms: times.length ? times[Math.floor(times.length / 2)] : null,
          agreement: agreeable.length ? agreeable.filter((r) => (JSON.parse(r.answer) as Answer).chosen_id === majority(r.task_id)).length / agreeable.length : null,
        },
        // Row numbers (tree order) are what a challenge cites.
        rows: rows.map((r, i) => {
          const it = items.get(r.task_id)!;
          const ans = JSON.parse(r.answer) as Answer;
          return {
            row: i,
            task_id: r.task_id,
            prompt: it.item.prompt,
            chosen: it.item.responses.find((x) => x.id === ans.chosen_id)?.text,
            chosen_id: ans.chosen_id,
            accepted: !!r.accepted,
            reason: disputedOnly && r.reason === "quality_check_failed" ? "qa_check_failed" : r.reason,
            gold: disputedOnly ? false : it.gold,
            elapsed_ms: r.elapsed_ms,
          };
        }),
      };
    });
  }

  /** The close message the requester signs: it reveals the gold set. */
  async closeMsg(cid: number) {
    const c = this.campaignRow(cid);
    const d = this.db.prepare("SELECT gold_salt, gold_file_hash FROM drafts WHERE id = ?").get(c.draft_id) as { gold_salt: string; gold_file_hash: string };
    const stats = this.stats(cid);
    return {
      close_campaign: {
        cid,
        gold_salt: d.gold_salt,
        gold_file_hash: d.gold_file_hash,
        gold_uri: `${this.cfg.publicUrl}/api/campaigns/${cid}/gold.json`,
        stats_hash: toHex(sha256(jcs(stats))),
      },
    };
  }

  /** Operator-reported QA statistics (their hash goes into the certificate). */
  stats(cid: number) {
    const r = this.db
      .prepare(
        `SELECT COUNT(*) AS rows,
                SUM(gold) AS gold_rows,
                SUM(CASE WHEN gold = 1 AND reason IS NOT 'quality_check_failed' THEN 1 ELSE 0 END) AS gold_ok,
                SUM(CASE WHEN reason = 'too_fast' THEN 1 ELSE 0 END) AS too_fast,
                SUM(CASE WHEN reason = 'low_gold_accuracy' THEN 1 ELSE 0 END) AS low_gold
         FROM rows WHERE cid = ? AND batch_seq IS NOT NULL`,
      )
      .get(cid) as Record<string, number | null>;
    return {
      format: "humanloop/stats/v1",
      cid,
      rows: r.rows ?? 0,
      gold_rows: r.gold_rows ?? 0,
      gold_accuracy: r.gold_rows ? Number(((r.gold_ok ?? 0) / r.gold_rows).toFixed(4)) : null,
      rejected_too_fast: r.too_fast ?? 0,
      rejected_low_gold_accuracy: r.low_gold ?? 0,
      qa_rules: { time_floor_ms: this.cfg.timeFloorMs, low_gold_accuracy: "fewer than half of ≥2 gold checks passed" },
    };
  }

  // ── Exports (after close) ───────────────────────────────────────────────

  private async requireClosed(cid: number) {
    const c = await this.chain.campaign(cid);
    if (!c || c.status !== "closed") throw new HttpError(409, "not_closed", "exports are published when the campaign closes");
    return c;
  }

  async goldFile(cid: number) {
    await this.requireClosed(cid);
    const c = this.campaignRow(cid);
    return JSON.parse((this.db.prepare("SELECT gold_file FROM drafts WHERE id = ?").get(c.draft_id) as { gold_file: string }).gold_file) as GoldFile;
  }

  evaluation(cid: number) {
    const row = this.db.prepare("SELECT publication FROM evaluations WHERE cid=?").get(cid) as
      | { publication: string }
      | undefined;
    return { publication: row ? JSON.parse(row.publication) : null };
  }

  async publishEvaluation(cid: number, body: unknown) {
    const c = await this.requireClosed(cid);
    const certificate = await this.chain.certificate(cid);
    const { declaration, decision } = (body ?? {}) as { declaration?: Declaration; decision?: string };
    if (!declaration || typeof decision !== "string" || decision.length > 1200)
      throw bad("bad_evaluation", "Provide a declaration and a decision of up to 1,200 characters.");
    const bundle = await this.auditBundle(cid);
    try {
      verifyAttribution(
        { campaign: c, certificate, rounds: [], enrollments: [] },
        bundle,
        this.terms(c.terms_hash),
        declaration,
      );
    } catch {
      throw bad("bad_evaluation", "Declaration does not match the committed terms and items.");
    }
    const publication = { declaration, decision: decision.trim() };
    const inserted = this.db
      .prepare("INSERT OR IGNORE INTO evaluations(cid,publication) VALUES(?,?)")
      .run(cid, JSON.stringify(publication));
    if (!inserted.changes) throw bad("already_published", "This campaign already has a public declaration.");
    return { publication };
  }

  async auditBundle(cid: number): Promise<AuditBundle> {
    await this.requireClosed(cid);
    const c = this.campaignRow(cid);
    const d = this.db.prepare("SELECT gold_salt, gold_file FROM drafts WHERE id = ?").get(c.draft_id) as { gold_salt: string; gold_file: string };
    const items = (this.db.prepare("SELECT task_id, item FROM items WHERE cid = ? ORDER BY task_id").all(cid) as any[]).map((i) => ({ task_id: i.task_id, item: JSON.parse(i.item) }));
    const batches = this.db.prepare("SELECT * FROM batches WHERE cid = ? AND round IS NOT NULL ORDER BY round, idx").all(cid) as BatchRowDb[];
    const out: BundleBatch[] = batches.map((b) => ({
      round: b.round!,
      index: b.idx!,
      enrollment_id: b.eid,
      batch_seq: b.batch_seq,
      rows: (this.db.prepare("SELECT * FROM rows WHERE cid = ? AND eid = ? AND batch_seq = ? ORDER BY task_id").all(cid, b.eid, b.batch_seq) as Row[]).map((r) => ({
        task_id: r.task_id,
        answer: JSON.parse(r.answer),
        nonce: r.nonce,
        sig: r.sig,
        accepted: !!r.accepted,
        gold: !!r.gold,
        ...(r.reason ? { reason: r.reason } : {}),
      })),
    }));
    return {
      format: "humanloop/audit/v1",
      chain_id: this.ctx.chainId,
      contract: this.ctx.contract,
      cid,
      items,
      gold: { salt: d.gold_salt, file: JSON.parse(d.gold_file) },
      batches: out,
    };
  }

  /** Hugging Face dataset card (README.md) for the JSONL export, with the provenance facts from the certificate. */
  async datasetCard(cid: number): Promise<string> {
    const c = await this.requireClosed(cid);
    const cert = (await this.chain.certificate(cid)) as (ChainCertificate & Record<string, unknown>) | null;
    const spec = this.spec(cid);
    const stats = this.stats(cid);
    const rows = (await this.exportJsonl(cid)).split("\n").filter(Boolean).length;
    const base = this.cfg.publicUrl;
    const size = rows < 1_000 ? "n<1K" : rows < 10_000 ? "1K<n<10K" : rows < 100_000 ? "10K<n<100K" : rows < 1_000_000 ? "100K<n<1M" : "n>1M";
    const yaml = (v: string) => JSON.stringify(v);
    const license = String(cert?.license_id ?? spec.license_id);
    const certUrl = `${base}/#/cert/${cid}`;
    const api = `${base}/api/campaigns/${cid}`;
    return [
      "---",
      `pretty_name: ${yaml(c.title)}`,
      `license: ${yaml(license.toLowerCase())}`,
      "task_categories:",
      "  - text-generation",
      "tags:",
      "  - human-feedback",
      "  - preference",
      "  - dpo",
      "  - verified-humans",
      "  - provenance",
      "  - meta-earth",
      "size_categories:",
      `  - ${yaml(size)}`,
      "configs:",
      "  - config_name: default",
      "    data_files: export.jsonl",
      "---",
      "",
      `# ${c.title}`,
      "",
      `Human preference data collected with [HumanLoop](${base}) on Meta Earth (\`${this.ctx.chainId}\`). Each row was signed by a campaign key registered to an ME ID at KYC level ≥ ${c.min_kyc_level}. Testnet identities are simulated. A signature cannot rule out AI assistance. The numbers below are computed by the HumanLoop contract, not reported by the operator.`,
      "",
      "| | |",
      "|---|---|",
      `| Labels | ${cert?.n_labels ?? "–"} |`,
      `| Unique verified humans (ME IDs) | ${cert?.n_unique_humans ?? "–"} |`,
      `| Max labels per human | ${cert?.max_labels_per_human ?? "–"} |`,
      `| ME ID level required | ≥ ${c.min_kyc_level} |`,
      `| Gold set revealed and matches its commitment | ${cert?.gold_revealed ? "yes" : "no"} |`,
      `| License · assignee | ${license} · ${cert?.assignee ?? spec.assignee} |`,
      `| Dataset root | \`${cert?.dataset_root ?? "–"}\` |`,
      `| Contract | \`${this.ctx.contract}\` |`,
      "",
      `Certificate and in-browser verifier: ${certUrl}`,
      "",
      "## Files",
      "",
      `- \`export.jsonl\` (${rows} rows): accepted, non-gold answers from batches the contract paid for. Fields: \`prompt\`, \`chosen\`, \`rejected\` (a string, or a list when more than two replies were shown), \`task_id\`, \`annotator\` (a per-campaign pseudonym of the ME ID, not linkable across campaigns from this file), \`displayed_order\`, \`campaign\`, \`round\`. Download: ${api}/export.jsonl`,
      `- \`audit.json\`: every row with its signature, the batches, the items and the revealed gold set. ${api}/audit.json`,
      `- \`stats.json\`: QA results and rules, operator-reported, with its hash in the certificate. ${api}/stats.json`,
      "",
      "## How it was collected",
      "",
      `- Instructions to workers: ${spec.instructions.replace(/\s+/g, " ").trim()}`,
      `- Reward: ${Number(c.reward_per_task) / 1e8} MEC (${c.reward_per_task} umec) per accepted task, paid by the contract after each review window.`,
      `- Quality checks: hidden gold questions with an objectively right answer (gold accuracy ${stats.gold_accuracy === null ? "–" : `${(stats.gold_accuracy * 100).toFixed(0)}%`}), and a minimum of ${stats.qa_rules.time_floor_ms / 1000} s per task. Rejected: ${stats.rejected_too_fast} too fast, ${stats.rejected_low_gold_accuracy} low gold accuracy.`,
      "- Replies were shown in a random order per task; the order is in `displayed_order` and in each signed answer.",
      `- Worker terms (hash \`${c.terms_hash}\`): ${base}/api/terms/${c.terms_hash}`,
      "",
      "## Verify it",
      "",
      `Open ${certUrl} and press **Verify the published audit bundle**, or run the verifier (\`verifyBundle\` in \`@humanloop/proofs\`) on \`audit.json\` against the contract's on-chain records. It checks every row signature, the worker-signed batch roots, the chain of roots up to the dataset root, the counts and the gold reveal.`,
      "",
      "## Limitations",
      "",
      "- \"Unique humans\" means unique ME IDs. On the Meta Earth testnet, ME IDs are simulated by ME's faucet; on mainnet the same contract query reads real KYC.",
      "- Verified people may still use AI tools; the QA checks reduce but don't remove this.",
      "- Each row is attributable on chain to an ME ID and wallet. Workers accepted this in the terms.",
      "",
    ].join("\n");
  }

  /** DPO-shaped JSONL: accepted, non-gold rows of accepted batches. */
  async exportJsonl(cid: number): Promise<string> {
    await this.requireClosed(cid);
    const rounds = new Map((await this.chain.rounds(cid)).map((r) => [r.round, r]));
    const enrollments = new Map((await this.chain.enrollments(cid)).map((e) => [e.enrollment_id, e]));
    const items = new Map((this.db.prepare("SELECT task_id, item FROM items WHERE cid = ? AND is_gold = 0").all(cid) as any[]).map((i) => [i.task_id, JSON.parse(i.item) as PreferenceItem]));
    const batches = this.db.prepare("SELECT * FROM batches WHERE cid = ? AND round IS NOT NULL ORDER BY round, idx").all(cid) as BatchRowDb[];
    const lines: string[] = [];
    for (const b of batches) {
      if (rounds.get(b.round!)?.batches[b.idx!]?.status !== "accepted") continue;
      const did = enrollments.get(b.eid)?.did ?? "";
      const annotator = createHmac("sha256", this.cfg.nullifierSecret).update(`${cid}:${did}`).digest("hex").slice(0, 16);
      const rows = this.db.prepare("SELECT * FROM rows WHERE cid = ? AND eid = ? AND batch_seq = ? AND accepted = 1 AND gold = 0 ORDER BY task_id").all(cid, b.eid, b.batch_seq) as Row[];
      for (const r of rows) {
        const it = items.get(r.task_id);
        if (!it) continue;
        const ans = JSON.parse(r.answer) as Answer;
        const chosen = it.responses.find((x) => x.id === ans.chosen_id)!;
        const rejected = it.responses.filter((x) => x.id !== ans.chosen_id);
        lines.push(
          JSON.stringify({
            prompt: it.prompt,
            chosen: chosen.text,
            rejected: rejected.length === 1 ? rejected[0].text : rejected.map((x) => x.text),
            task_id: r.task_id,
            annotator,
            displayed_order: ans.displayed_order,
            campaign: cid,
            round: b.round,
          }),
        );
      }
    }
    return lines.join("\n") + (lines.length ? "\n" : "");
  }
}
