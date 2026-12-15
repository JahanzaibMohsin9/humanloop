import { useMemo, useState } from "react";
import {
  ArrowUpRight,
  ArrowRight,
  Download,
  Archive,
  FlaskConical,
  ShieldCheck,
  FileCheck2,
  Layers3,
} from "lucide-react";
import { verifyBundle } from "@humanloop/proofs";
import { makePack } from "@humanloop/proofs/pack";
import { examples, recorded } from "@humanloop/proofs/study";
import scale from "../../../packages/proofs/test-vectors/scale.json";
import { Judge, TrainingLab, ReviewBoundary } from "./Judge";
import { QualityPage, saveFile } from "./Quality";
import { PINNED } from "../network";
import { formatMec } from "../api";

declare const __COMMIT__: string;
const repo = "https://github.com/JahanzaibMohsin9/humanloop";
declare const __REVISION__: string;
const revision = __REVISION__ === "dev" ? "main" : __REVISION__;
const source = repo + "/tree/" + revision;
const fileUrl = repo + "/blob/" + revision;
const seconds = (ms: number) => (ms / 1000).toFixed(2) + " s";
const fmt = (n: number) => n.toLocaleString("en-US");
const names: Record<number, string> = {
  7: "Two reviewers, one narrow lead",
  8: "Challenge upheld",
  11: "Safety and accuracy",
  3: "Two payout rounds",
  4: "End-to-end settlement",
};

function Workload() {
  const [metric, setMetric] = useState<
    "verify_ms" | "peak_rss_mib" | "pack_bytes" | "signatures_per_second" | "labels_per_second"
  >("verify_ms");
  const [size, setSize] = useState(10000);
  const row = scale.results.find((r) => r.labels === size)!;
  const read = (r: typeof row) =>
    metric === "labels_per_second" ? Math.round((1000 * r.labels) / r.verify_ms) : r[metric];
  const max = Math.max(...scale.results.map(read));
  const unit = (value: number) =>
    metric === "verify_ms"
      ? seconds(value)
      : metric === "pack_bytes"
        ? (value / 1e6).toFixed(2) + " MB"
        : metric === "peak_rss_mib"
          ? value + " MiB"
          : fmt(value) + " / s";
  return (
    <section className="r-card" id="scale">
      <div className="r-heading">
        <div>
          <div className="eyebrow">Synthetic · Local Node.js run</div>
          <h2>Verification at scale</h2>
        </div>
        <button
          className="ghost"
          onClick={() => saveFile("humanloop-scale.json", JSON.stringify(scale, null, 2), "application/json")}
        >
          <Download />
          Raw results
        </button>
      </div>
      <p>
        Median of five runs per size. 100 prompts, 20 answers per batch and up to 50 batches per round. These are
        generated signatures and local records. No testnet throughput or user activity is implied.
      </p>
      <div className="review-options">
        {(
          [
            ["verify_ms", "Verify time"],
            ["labels_per_second", "Labels / sec"],
            ["signatures_per_second", "Signatures / sec"],
            ["peak_rss_mib", "Peak memory"],
            ["pack_bytes", "Pack size"],
          ] as const
        ).map(([key, title]) => (
          <button key={key} className="ghost" aria-pressed={metric === key} onClick={() => setMetric(key)}>
            {title}
          </button>
        ))}
      </div>
      <div className="scale-bars">
        {scale.results.map((r) => (
          <button key={r.labels} aria-pressed={row === r} onClick={() => setSize(r.labels)}>
            <span>{fmt(r.labels)} labels</span>
            <i>
              <i style={{ width: (100 * read(r)) / max + "%" }} />
            </i>
            <b>{unit(read(r))}</b>
          </button>
        ))}
      </div>
      <div className="r-board" aria-live="polite">
        <div className="board-top">
          <b>{fmt(row.labels)} labels</b>
          <span>
            {row.batches} batches · {row.rounds} round{row.rounds === 1 ? "" : "s"}
          </span>
        </div>
        <div className="scale-values">
          {[
            ["Full verification", seconds(row.verify_ms)],
            ["Signatures / sec", row.signatures_per_second],
            ["Root rebuild", row.roots_ms + " ms"],
            ["Verified export", seconds(row.export_ms)],
            ["Build pack", seconds(row.pack_ms)],
            ["Missing row", row.missing_row_detected ? "Caught" : "Failed"],
          ].map(([label, value]) => (
            <div key={label}>
              <small>{label}</small>
              <b>{value}</b>
            </div>
          ))}
        </div>
      </div>
      <div className="q-range">
        <h3>Run times · {fmt(size)} labels</h3>
        <table>
          <thead>
            <tr>
              <th>Stage</th>
              <th>Min</th>
              <th>Median</th>
              <th>Max</th>
            </tr>
          </thead>
          <tbody>
            {(
              [
                ["signature_ms", "Signatures"],
                ["roots_ms", "Roots"],
                ["verify_ms", "Verify"],
                ["export_ms", "Export"],
                ["pack_ms", "ZIP"],
              ] as const
            ).map(([key, label]) => {
              const values = row.samples.map((x) => x[key]);
              const display = (v: number) => (key === "roots_ms" ? v.toFixed(1) + " ms" : seconds(v));
              return (
                <tr key={key}>
                  <th>{label}</th>
                  <td>{display(Math.min(...values))}</td>
                  <td>
                    <b>{display(row[key])}</b>
                  </td>
                  <td>{display(Math.max(...values))}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <details className="review-detail">
        <summary>Reproduce the measurement</summary>
        <p>
          Run <code>npm ci</code> and <code>npm run scale</code> from the <a href={source}>source checkout</a>. Each
          size runs five times in fresh processes. Labels per second uses full verification. Signature throughput times
          answer signatures alone. Timings vary. Peak RSS includes generation. Root timing uses precomputed leaves.
          Export and ZIP creation each include their own verification. Do not add the timings together.
        </p>
        <p>
          {scale.cpu} · {scale.runtime} · {scale.platform} {scale.arch}
        </p>
        <code>{row.training_sha256}</code>
      </details>
      <details className="review-detail">
        <summary>Compare with a recorded testnet settlement</summary>
        <p>
          Campaign 4 settled three rows, including one quality check. Its{" "}
          <a
            href={
              PINNED.lcd + "/cosmos/tx/v1beta1/txs/FC18705345DD21339FFF00B3C47DFA6DFB5CDDB9D7823D3A492A72BF7249AB2F"
            }
          >
            proposal used 305,164 gas
          </a>{" "}
          and{" "}
          <a
            href={
              PINNED.lcd + "/cosmos/tx/v1beta1/txs/1F2E41366C4620FF1356B39181642077A297431391823D41B36AA508CD113DC9"
            }
          >
            finalization used 319,881 gas
          </a>
          . The two transactions used 625,045 gas in total. Gas is separate from reviewer payments.
        </p>
      </details>
    </section>
  );
}
function EvidenceLibrary() {
  const datasets = useMemo(
    () =>
      examples.map((id) => {
        const x = recorded(id);
        return { ...x, checks: verifyBundle(x.evidence.bundle, x.evidence.chain).checks.length };
      }),
    [],
  );
  const ids = new Set<string>();
  for (const x of datasets)
    for (const round of x.evidence.chain.rounds)
      for (const b of round.batches) {
        if (b.status === "accepted" && b.accepted_count > b.gold_count)
          ids.add(x.evidence.chain.enrollments.find((e) => e.enrollment_id === b.enrollment_id)!.did);
      }
  const [mode, setMode] = useState("All");
  return (
    <div className="review">
      <div className="r-tools">
        <a href="#/submission">← Submission</a>
        <a href="#/lab">Training Lab ↗</a>
      </div>
      <div className="eyebrow">Saved records · 14 Dec 2026</div>
      <h1>Evidence library</h1>
      <p className="r-lead">
        Five closed examples, reconstructed in your browser. Open a benchmark for a fresh network read or keep a
        verified archive for offline inspection.
      </p>
      <div className="r-board totals">
        {[
          ["Certified votes", datasets.reduce((n, x) => n + x.file.count, 0)],
          ["Voting testnet IDs", ids.size],
          ["Dataset checks", datasets.reduce((n, x) => n + x.checks, 0)],
          ["Transaction proofs", datasets.reduce((n, x) => n + x.records.length, 0)],
        ].map(([label, n]) => (
          <div key={label}>
            <b>{n}</b>
            <span>{label}</span>
          </div>
        ))}
      </div>
      <div className="r-heading">
        <h2>Certified datasets</h2>
        <div className="review-options">
          {["All", "Disputed", "Multiple voters"].map((m) => (
            <button className="ghost" key={m} aria-pressed={mode === m} onClick={() => setMode(m)}>
              {m}
            </button>
          ))}
        </div>
      </div>
      <div className="library">
        {datasets
          .filter(
            (x) =>
              mode === "All" ||
              (mode === "Disputed"
                ? x.evidence.chain.rounds.some((r) => r.batches.some((b) => b.challenge))
                : x.report.preference_dids > 1),
          )
          .map(({ evidence: e, checks, report: r, records }) => (
            <article key={r.campaign}>
              <div>
                <small>
                  Campaign #{r.campaign} · {checks} checks passed
                </small>
                <h3>{names[r.campaign]}</h3>
                <span>
                  {r.tally.rows} paid vote{r.tally.rows === 1 ? "" : "s"} · {r.preference_dids} voting ID
                  {r.preference_dids === 1 ? "" : "s"} · {formatMec(r.paid_umec)} paid · {records.length} tx proof
                  {records.length === 1 ? "" : "s"}
                </span>
              </div>
              <div className="r-steps">
                <a href={"#/benchmark/" + r.campaign}>View benchmark ↗</a>
                <button
                  className="ghost"
                  aria-label={"Proof pack for campaign " + r.campaign}
                  onClick={() => saveFile("humanloop-campaign-" + r.campaign + ".zip", makePack(e), "application/zip")}
                >
                  <Archive />
                  ZIP
                </button>
              </div>
            </article>
          ))}
      </div>
      <p className="r-note">
        DIDs are deduplicated across paid preference rows. The same simulated ID can participate in several campaigns.
        These records do not establish independent human participation.
      </p>
      <Workload />
    </div>
  );
}
function Submission() {
  const cards = [
    {
      icon: ShieldCheck,
      name: "Judge Mode",
      copy: "Change a vote and replay an upheld dispute in seven steps.",
      url: "#/judge",
    },
    {
      icon: FlaskConical,
      name: "Training Lab",
      copy: "Fit a local reranker, edit an input and test the import gate.",
      url: "#/lab",
    },
    {
      icon: FileCheck2,
      name: "Live benchmark",
      copy: "Recount paid votes directly against Meta Earth testnet data.",
      url: "#/benchmark/7",
    },
    {
      icon: Layers3,
      name: "Evidence library",
      copy: "Review five datasets, download proof packs and compare scale runs.",
      url: "#/evidence",
    },
  ];
  return (
    <div className="review">
      <div className="r-board submit-hero">
        <div className="eyebrow">HARBOR 2026 · AI and Trust Infrastructure</div>
        <h1>HumanLoop</h1>
        <p>AI teams can trace feedback from an enrolled ME ID to the exact preference file used for training.</p>
        <div className="r-steps">
          <a className="button" href="#/judge">
            Start Judge Mode <ArrowRight />
          </a>
          <a href="/judge-offline.html" download>
            Save offline tour <Download size={16} />
          </a>
        </div>
      </div>
      <section className="r-card q-matrix">
        <div className="eyebrow">HARBOR 2026 · Judging criteria</div>
        <h2>Explore the evidence</h2>
        {[
          [
            "30",
            "Technical implementation",
            "Contract tests, verifier checks and the web build.",
            "Test results",
            repo + "/actions/workflows/verify.yml",
          ],
          [
            "25",
            "ME application",
            "DID enrollment, escrow and an upheld challenge.",
            "Inspect settlement",
            "#/benchmark/8",
          ],
          [
            "20",
            "Product value",
            "Inspect a failing answer and decide what to hold back.",
            "Quality review",
            "#/quality",
          ],
          ["15", "Innovation", "Edit a signed choice and test the import gate.", "Try an edit", "#/lab"],
          ["10", "User experience", "Seven steps, saved evidence and no wallet.", "Take the tour", "#/judge"],
        ].map(([weight, title, desc, action, url]) => (
          <a key={title} href={url}>
            <b>{weight}%</b>
            <div>
              <strong>{title}</strong>
              <p>{desc}</p>
            </div>
            <span>{action} ↗</span>
          </a>
        ))}
        <p className="r-note">
          Weights come from the <a href="https://www.mec.me/en-US/hackathon/harbor">HARBOR rubric</a>.{" "}
          <a href={source + "/demo/consumer"}>Run the Python example ↗</a>
        </p>
      </section>
      <div className="duo submit-links">
        {cards.map(({ icon: Icon, name, copy, url }) => (
          <a href={url} key={url}>
            <Icon />
            <h2>
              {name} <ArrowUpRight size={17} />
            </h2>
            <span>{copy}</span>
          </a>
        ))}
      </div>
      <div className="r-card">
        <h2>How it works</h2>
        <p>
          Requesters commit prompts, answer pairs and terms before funding MEC escrow. The contract checks ME ID
          eligibility and limits each ID to one seat. Reviewers sign answers and receipts. A challenge can remove an
          entire batch before settlement. Buyers can reconstruct the paid preferences and reject changes.
        </p>
        <p>
          <b>Evidence limits.</b> The examples use simulated testnet identities. Signatures identify enrolled keys. The
          external pilot and independent role demonstration are pending. Model commitments bind requester declarations
          and cannot authenticate provider generation.
        </p>
        <div className="r-steps">
          <a href="#/preview">Try labeling ↗</a>
          <a href="#/new">Create a campaign ↗</a>
          <a href={source}>Source · {__COMMIT__} ↗</a>
          <a href={fileUrl + "/docs/JUDGE_QUICKSTART.md"}>Judge guide ↗</a>
          <a href={fileUrl + "/demo/run_records.json"}>Run records ↗</a>
        </div>
      </div>
      <div className="r-card">
        <h2>Reproduce the checks</h2>
        <p>From the repository root, use Node 24. No signing keys required.</p>
        <pre>
          npm ci{"\n"}npm run judge:offline -- --all{"\n"}npm run judge -- --all{"\n"}npm run scale
        </pre>
        <p>
          For the <a href={source + "/demo/consumer"}>Python consumer</a>, install Python 3.10+ and run{" "}
          <code>python demo/consumer/humanloop.py</code> after npm ci. Open the{" "}
          <a href="/HumanLoop.ipynb" download>
            notebook
          </a>{" "}
          from the repository root to inspect each step.
        </p>
        <p className="r-note">
          The offline tour runs entirely from a saved HTML file. Offline evidence relies on repository checkpoints. Use
          the live command for a fresh contract read.
        </p>
      </div>
    </div>
  );
}
export default function Review({ page }: { page: string }) {
  return (
    <ReviewBoundary>
      {page === "judge" ? (
        <Judge />
      ) : page === "quality" ? (
        <QualityPage />
      ) : page === "lab" ? (
        <TrainingLab />
      ) : page === "submission" ? (
        <Submission />
      ) : (
        <EvidenceLibrary />
      )}
    </ReviewBoundary>
  );
}
