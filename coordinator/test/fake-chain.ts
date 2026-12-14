// An in-memory stand-in for the humanloop contract: enough of its rules
// (receipt checks, round roots, stats, certificate) for end-to-end tests.
import {
  ChainCertificate,
  ChainEnrollment,
  ChainRound,
  Ctx,
  acceptedRoot,
  datasetRoot,
  fromBase64,
  fromHex,
  goldCommitment,
  merkleRoot,
  receiptHash,
  toHex,
  verifyDigest,
} from "@humanloop/proofs";
import type { BatchInput, CanEnroll, Chain, ChainCampaign, TxSummary } from "../src/chain.js";

export class FakeChain implements Chain {
  ctx: Ctx = { chainId: "mechain_400-1", contract: "me1fakecontract" };
  operator = "me1operator";
  time = Math.floor(Date.now() / 1000);
  campaigns = new Map<number, ChainCampaign>();
  enrollmentsBy = new Map<number, ChainEnrollment[]>();
  roundsBy = new Map<number, (ChainRound & { proposed_at: number })[]>();
  certs = new Map<number, ChainCertificate>();
  txs = new Map<string, TxSummary>();
  dids = new Map<string, { did: string; level: number }>();
  private n = 0;

  async now() {
    return this.time;
  }
  async config() {
    return { fee_bps: 500, max_escrow_per_campaign: "10000000000", arbiters: ["me1arbiter"] };
  }
  async campaign(cid: number) {
    return structuredClone(this.campaigns.get(cid) ?? null);
  }
  async enrollmentById(cid: number, eid: number) {
    return this.enrollmentsBy.get(cid)?.find((e) => e.enrollment_id === eid) ?? null;
  }
  async enrollments(cid: number) {
    return this.enrollmentsBy.get(cid) ?? [];
  }
  async rounds(cid: number) {
    return structuredClone(this.roundsBy.get(cid) ?? []);
  }
  async round(cid: number, round: number) {
    return structuredClone(this.roundsBy.get(cid)?.find((r) => r.round === round) ?? null);
  }
  async certificate(cid: number) {
    return this.certs.get(cid) ?? null;
  }
  async canEnroll(cid: number, address: string): Promise<CanEnroll> {
    const d = this.dids.get(address);
    const base = { did: d?.did ?? null, kyc_level: d?.level ?? null, min_kyc_level: 2, enrollment_id: null };
    if (!d) return { ok: false, code: "no_me_id", reason: "no ME ID", ...base };
    return { ok: true, code: "ok", reason: "", ...base };
  }
  async tx(hash: string) {
    return this.txs.get(hash) ?? null;
  }

  private hash() {
    return (++this.n).toString(16).toUpperCase().padStart(64, "0");
  }

  /** The requester's wallet sending create_campaign. */
  createCampaign(requester: string, msg: { create_campaign: { campaign: any } }): string {
    const m = msg.create_campaign.campaign;
    const cid = this.campaigns.size + 1;
    const funded = BigInt(m.reward_per_task) * BigInt(m.max_tasks);
    this.campaigns.set(cid, {
      id: cid,
      requester,
      operator: this.operator,
      arbiter: m.arbiter ?? "me1arbiter",
      title: m.title,
      item_root: m.item_root,
      terms_hash: m.terms_hash,
      gold_commitment: m.gold_commitment,
      reward_per_task: m.reward_per_task,
      max_tasks: m.max_tasks,
      max_tasks_per_worker: m.max_tasks_per_worker,
      min_kyc_level: m.min_kyc_level,
      fee_bps: 500,
      challenge_bond_bps: m.challenge_bond_bps,
      timing: m.timing,
      status: "open",
      ledger: { escrow_available: funded.toString() },
      stats: { rows_settled: 0, tasks_credited: 0, gold_credited: 0, n_unique_humans: 0, max_labels_per_human: 0 },
      dataset_roots: [],
      n_enrollments: 0,
      n_rounds: 0,
      created_at: this.time,
    });
    const hash = this.hash();
    this.txs.set(hash, { hash, code: 0, sender: requester, wasm: { action: "create_campaign", cid: String(cid), _contract_address: this.ctx.contract } });
    return hash;
  }

  /** A worker's own Enroll tx. */
  enroll(cid: number, address: string, sessionPubkey: Uint8Array): number {
    const d = this.dids.get(address);
    if (!d) throw new Error("no ME ID");
    const c = this.campaigns.get(cid)!;
    const list = this.enrollmentsBy.get(cid) ?? [];
    if (list.some((e) => e.did === d.did)) throw new Error("already enrolled");
    c.n_enrollments += 1;
    list.push({ enrollment_id: c.n_enrollments, did: d.did, address, session_pubkey: Buffer.from(sessionPubkey).toString("base64") });
    this.enrollmentsBy.set(cid, list);
    return c.n_enrollments;
  }

  async proposeRound(cid: number, batches: BatchInput[]) {
    const c = this.campaigns.get(cid)!;
    for (const b of batches) {
      const e = await this.enrollmentById(cid, b.enrollment_id);
      const rh = receiptHash(this.ctx, { cid, enrollmentId: b.enrollment_id, batchSeq: b.batch_seq, batchRoot: fromHex(b.batch_root), submittedCount: b.submitted_count });
      if (!e || !verifyDigest(fromBase64(e.session_pubkey), rh, fromBase64(b.receipt_sig))) throw new Error("BadReceipt");
      const value = BigInt(c.reward_per_task) * BigInt(b.accepted_count);
      c.ledger.escrow_available = (BigInt(c.ledger.escrow_available) - value).toString();
    }
    c.n_rounds += 1;
    const round = c.n_rounds;
    const list = this.roundsBy.get(cid) ?? [];
    list.push({
      round,
      proposed_at: this.time,
      status: "proposed",
      round_root: null,
      batches: batches.map((b) => ({
        ...b,
        accepted_root: toHex(acceptedRoot(b.accepted_count, fromHex(b.accepted_subtree))),
        value: (BigInt(c.reward_per_task) * BigInt(b.accepted_count)).toString(),
        status: "pending" as const,
        late: false,
      })),
    });
    this.roundsBy.set(cid, list);
    return { round, txHash: this.hash() };
  }

  /** Requester challenge (batch becomes disputed). */
  dispute(cid: number, round: number, index: number, rows: number[], reason: string) {
    const b = this.roundsBy.get(cid)!.find((r) => r.round === round)!.batches[index];
    b.status = "disputed";
    b.challenge = { rows, reason, bond: "100", challenged_at: this.time, outcome: null, resolved_at: null };
  }

  /** Requester challenge + arbiter ruling, collapsed: the batch is rejected. */
  reject(cid: number, round: number, index: number) {
    const b = this.roundsBy.get(cid)!.find((r) => r.round === round)!.batches[index];
    b.status = "rejected";
    const c = this.campaigns.get(cid)!;
    c.stats.rows_settled += b.submitted_count;
  }

  private labels = new Map<string, number>();

  async finalizeRound(cid: number, round: number) {
    const c = this.campaigns.get(cid)!;
    const r = this.roundsBy.get(cid)!.find((x) => x.round === round)!;
    if (this.time < r.proposed_at + c.timing.settlement_window) throw new Error("TooEarly");
    const roots: Uint8Array[] = [];
    for (const b of r.batches) {
      if (b.status !== "pending") continue;
      b.status = "accepted";
      roots.push(fromHex(b.accepted_root));
      const key = `${cid}:${b.enrollment_id}`;
      const before = this.labels.get(key);
      if (before === undefined && b.accepted_count > 0) c.stats.n_unique_humans += 1;
      const labels = (before ?? 0) + b.accepted_count - b.gold_count;
      if (b.accepted_count > 0 || before !== undefined) this.labels.set(key, labels);
      c.stats.max_labels_per_human = Math.max(c.stats.max_labels_per_human, labels);
      c.stats.tasks_credited += b.accepted_count;
      c.stats.gold_credited += b.gold_count;
      c.stats.rows_settled += b.submitted_count;
    }
    const rr = merkleRoot(roots);
    if (rr) {
      r.round_root = toHex(rr);
      c.dataset_roots.push(toHex(rr));
    }
    r.status = "finalized";
    return { txHash: this.hash() };
  }

  /** The requester's close_campaign tx. */
  close(cid: number, msg: { close_campaign: { gold_salt: string; gold_file_hash: string } }) {
    const c = this.campaigns.get(cid)!;
    const m = msg.close_campaign;
    if (toHex(goldCommitment(fromHex(m.gold_salt), fromHex(m.gold_file_hash))) !== c.gold_commitment) throw new Error("GoldMismatch");
    c.status = "closed";
    const s = c.stats;
    const dr = datasetRoot(c.dataset_roots.map(fromHex));
    this.certs.set(cid, {
      cid,
      terms_hash:c.terms_hash,
      dataset_root: dr ? toHex(dr) : null,
      dataset_roots: c.dataset_roots.slice(),
      item_root: c.item_root,
      n_labels: s.tasks_credited - s.gold_credited,
      n_unique_humans: s.n_unique_humans,
      max_labels_per_human: s.max_labels_per_human,
      rows_settled: s.rows_settled,
      rows_rejected: s.rows_settled - s.tasks_credited,
      gold_credited: s.gold_credited,
      gold_revealed: true,
      gold_file_hash: m.gold_file_hash,
    });
  }
}
