import { zipSync, unzipSync } from "fflate";
import { checkpoint, recordsFor, verifyBlocks } from "./blocks.js";
import { sha256, toHex, utf8, fromUtf8, equalBytes } from "./bytes.js";
import { fingerprint, verifyAttribution, Declaration, decision } from "./provenance.js";
import { verifiedExport } from "./export.js";
import { tallyPreferences } from "./tally.js";
import type { OnChain, AuditBundle } from "./verify.js";
import { jcs } from "./jcs.js";
export { checkpoint, recordsFor, verifyBlocks };
export interface Evidence {
  chain: OnChain;
  bundle: AuditBundle;
  terms: string;
  declaration?: Declaration | null;
}

export function evaluate({ chain, bundle, terms, declaration }: Evidence) {
  const file = verifiedExport(bundle, chain);
  // The training export only requires paid batches. Quality statistics also
  // need every rejected batch so an omitted failure cannot inflate accuracy.
  const required = chain.rounds.flatMap((r) => r.batches.filter((b) => b.status === "accepted" || b.status === "rejected"));
  if (
    required.length !== bundle.batches.length ||
    bundle.batches.some((b) => !required.includes(chain.rounds.find((r) => r.round === b.round)!.batches[b.index]))
  )
    throw Error("The benchmark needs every settled batch, including rejected work.");
  const commitment = verifyAttribution(chain, bundle, terms, declaration);
  const tally = tallyPreferences(bundle, chain);
  const checks = new Map(bundle.gold!.file.items.map((i) => [i.task_id, (i.expected as { chosen_id: string }).chosen_id]));
  let correct = 0,
    attempted = 0;
  const seats = new Set<string>();
  for (const b of bundle.batches) {
    const accepted = chain.rounds.find((r) => r.round === b.round)?.batches[b.index].status === "accepted";
    for (const r of b.rows) {
      if (r.gold) {
        attempted++;
        if (checks.get(r.task_id) && (r.answer as { chosen_id: string }).chosen_id === checks.get(r.task_id)) correct++;
      } else if (accepted && r.accepted) seats.add(chain.enrollments.find((e) => e.enrollment_id === b.enrollment_id)!.did);
    }
  }
  const repeated = tally.items.filter((i) => i.total > 1);
  const prompts = bundle.items.length - checks.size;
  const c = chain.campaign as OnChain["campaign"] & { created_at: number; ledger: Record<string, string> };
  const closed = (chain.certificate as { closed_at?: number })?.closed_at;
  const cost = BigInt(c.ledger.paid_total) + BigInt(c.ledger.fees_total);
  const report = {
    campaign: bundle.cid,
    network: bundle.chain_id,
    contract: bundle.contract,
    dataset_root: chain.certificate!.dataset_root,
    training_sha256: file.digest,
    commitment,
    declaration: declaration ?? null,
    rule_result: decision(tally, prompts, declaration),
    prompts,
    tally,
    preference_dids: seats.size,
    repeated: repeated.length,
    unanimous: repeated.filter((i) => Object.values(i.votes).includes(i.total)).length,
    quality: { correct, attempted },
    rejected: chain.certificate!.rows_rejected,
    paid_umec: c.ledger.paid_total,
    fees_umec: c.ledger.fees_total,
    cost_per_label_umec: file.count ? String((cost + BigInt(Math.floor(file.count / 2))) / BigInt(file.count)) : null,
    duration_seconds: closed && c.created_at ? closed - c.created_at : null,
  };
  return { report, file };
}

const guide = `# HumanLoop proof pack

From an independently obtained HumanLoop checkout with Node 24 and npm ci, run
npm run verify -- --file PATH.zip
Add --training PATH.jsonl to compare the exact file you received.
Add --live to compare the contract state with Meta Earth. This is required for
campaigns without a checkpoint in your verifier. No wallet is used.

The verifier rebuilds signed preferences, the evaluation and the complete ZIP.
Keep the original ZIP. Repacking changes the bytes. All digests inside the ZIP
are for convenience. Trust the verifier's independently obtained checkpoint
file, never roots supplied by this archive alone. It pins an LCD state digest
and the data and next-block result roots for selected transactions. It does
not authenticate the validator set, event text, or LCD state via a light client.
A model declaration proves prior attribution only. A missing declaration
leaves attribution unknown. Reviewers may have used automated assistance.
`;
function archive(e: Evidence, proofs: ReturnType<typeof recordsFor>) {
  const { file, report } = evaluate(e);
  const records = verifyBlocks(e.bundle.cid, proofs);
  const entries: Record<string, Uint8Array> = {
    "VERIFY.md": utf8(guide),
    "certificate.json": utf8(jcs(e.chain.certificate)),
    "chain.json": utf8(jcs(e.chain)),
    "audit-bundle.json": utf8(jcs(e.bundle)),
    "terms.txt": utf8(e.terms),
    "training.jsonl": utf8(file.jsonl),
    "evaluation-report.json": utf8(jcs(report)),
    "transactions.json": utf8(jcs(records)),
    "block-proofs.json": utf8(jcs(proofs)),
  };
  if (e.declaration) entries["declaration.json"] = utf8(jcs(e.declaration));
  entries["manifest.json"] = utf8(
    jcs({
      format: "humanloop/pack/v1",
      cid: e.bundle.cid,
      sha256: Object.fromEntries(Object.entries(entries).map(([k, v]) => [k, toHex(sha256(v))])),
    }),
  );
  // Stored, fixed timestamp. Only the canonical byte sequence is accepted.
  return { file, report, records, pack: zipSync(entries, { level: 0, mtime: new Date(2020, 0, 1) }) };
}
export function preparePack(e: Evidence) {
  const pin = checkpoint(e.bundle.cid);
  if (pin && fingerprint(e.chain) !== pin.state) throw Error("Campaign state differs from checkpoint.");
  return archive(e, recordsFor(e.bundle.cid));
}
export function makePack(e: Evidence) {
  return preparePack(e).pack;
}
export async function checkPack(
  bytes: Uint8Array,
  src: { chainId: string; contract: string },
  live?: (cid: number) => Promise<OnChain>,
  training?: Uint8Array,
) {
  if (bytes.length > 32 * 1024 * 1024) throw Error("Archive exceeds 32 MiB.");
  let budget = bytes.length;
  const entries = unzipSync(bytes, {
    filter(f) {
      if (f.compression !== 0 || f.size !== f.originalSize || (budget -= f.size) < 0)
        throw Error("Unexpected archive encoding.");
      return true;
    },
  });
  const parse = (k: string) => JSON.parse(fromUtf8(entries[k + ".json"]));
  const chain: OnChain = parse("chain");
  const cid = chain.campaign.id;
  if (
    !Number.isSafeInteger(cid) ||
    cid <= 0 ||
    chain.source?.contract !== src.contract ||
    chain.source.chain_id !== src.chainId
  )
    throw Error("Wrong network, campaign or contract.");
  const pin = checkpoint(cid);
  if (!pin && !live) throw Error("No independent state checkpoint. Retry with --live.");
  if (pin && fingerprint(chain) !== pin.state) throw Error("State checkpoint mismatch.");
  if (live && fingerprint(await live(cid)) !== fingerprint(chain)) throw Error("Live campaign state mismatch.");
  const e = {
    chain,
    bundle: parse("audit-bundle"),
    terms: fromUtf8(entries["terms.txt"]),
    declaration: entries["declaration.json"] ? parse("declaration") : null,
  };
  const rebuilt = archive(e, parse("block-proofs"));
  if (!equalBytes(rebuilt.pack, bytes)) throw Error("Proof pack differs from the reconstructed files.");
  if (training && !equalBytes(entries["training.jsonl"], training))
    throw Error("Supplied training file differs from the verified JSONL.");
  return {
    cid,
    labels: chain.certificate!.n_labels,
    transactions: pin?.records.length ?? 0,
    digest: toHex(sha256(entries["training.jsonl"])),
    file: rebuilt.file,
    report: rebuilt.report,
  };
}
