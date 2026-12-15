import { verifyBundle } from "@humanloop/proofs";
import { examples, recorded } from "@humanloop/proofs/study";
export function loadEvidence() {
  const datasets = examples.map((id) => {
    const x = recorded(id);
    return { ...x, checks: verifyBundle(x.evidence.bundle, x.evidence.chain).checks.length };
  });
  const ids = new Set<string>();
  for (const x of datasets)
    for (const round of x.evidence.chain.rounds)
      for (const b of round.batches) {
        if (b.status === "accepted" && b.accepted_count > b.gold_count)
          ids.add(x.evidence.chain.enrollments.find((e) => e.enrollment_id === b.enrollment_id)!.did);
      }
  const metrics = [
    ["Certified datasets", datasets.length],
    ["Certified votes", datasets.reduce((n, x) => n + x.file.count, 0)],
    ["Voting testnet IDs", ids.size],
    ["Verification checks", datasets.reduce((n, x) => n + x.checks, 0)],
  ] as const;
  return { datasets, metrics, transactions: datasets.reduce((n, x) => n + x.records.length, 0) };
}
