import { useMemo, useState, useEffect, useRef } from "react";
import { CheckCircle2, ExternalLink, ArrowRight, Layers3 } from "lucide-react";
import { recorded } from "@humanloop/proofs/study";
import { qualityReview } from "@humanloop/proofs/quality";
import { PINNED } from "../network";
import { formatMec } from "../api";

type Data = ReturnType<typeof recorded>;
const explanations = [
  [
    "Identity",
    "Separate accounts can look like different people.",
    "The contract checks the native ME ID and verification level. A second seat for the same ID was refused.",
    "7/2",
    "enroll_for",
  ],
  [
    "Edited vote",
    "An exported spreadsheet can change without a trace.",
    "The wallet registers a session key on ME. Altering a choice invalidates the signed answer.",
    "7/3",
    "Session signature",
  ],
  [
    "Dispute",
    "A platform may decide which work to pay for in private.",
    "The requester bonds a challenge. An upheld ruling excludes a batch before settlement.",
    "8/4",
    "resolve",
  ],
  [
    "Delivery",
    "A buyer has to trust the file they receive.",
    "The verifier reconstructs paid preferences against the dataset roots and the ME certificate.",
    "7/5",
    "close_campaign",
  ],
  [
    "Outage",
    "A hosted report may go offline with its server.",
    "A saved proof pack can be checked against trusted checkpoints without a fresh network read.",
    "7/6",
    "Offline check",
  ],
];
export function WhyME({ offline = false }: { offline?: boolean }) {
  const [which, setWhich] = useState(0);
  const [, problem, benefit, url, call] = explanations[which];
  return (
    <div className="me-compare">
      <div className="review-options" role="group" aria-label="Compare feedback workflows">
        {explanations.map(([name], i) => (
          <button className="ghost" key={name} aria-pressed={which === i} onClick={() => setWhich(i)}>
            {name}
          </button>
        ))}
      </div>
      <div className="duo" aria-live="polite">
        <div>
          <b>Account-based workflow</b>
          <p>{problem}</p>
        </div>
        <div>
          <b>HumanLoop on Meta Earth</b>
          <p>{benefit}</p>
          {offline ? <code>{call}</code> : <a href={"#/timeline/" + url}>{call} · View evidence ↗</a>}
        </div>
      </div>
    </div>
  );
}
type Entry = {
  title: string;
  kind: string;
  detail: string;
  value: string;
  proof: Data["records"];
  action?: string;
  url?: string;
  link?: string;
};
function journey(d: Data) {
  const { file, report, evidence, records } = d;
  const cid = report.campaign;
  const byHeight = (...heights: number[]) =>
    heights.map((h) => {
      const record = records.find((r) => r.height === h);
      if (!record) throw Error("Missing pinned transaction");
      return record;
    });
  const tx = (title: string, detail: string, action: string, ...heights: number[]): Entry => ({
    title,
    detail,
    kind: "ME transaction",
    action,
    value: action,
    proof: byHeight(...heights),
  });
  const batches = evidence.chain.rounds.flatMap((r) => r.batches);
  const signed: Entry = {
    title: "Choices signed",
    kind: "Signed evidence",
    detail:
      "Each enrolled session key signs the answer and display order. Batch receipts commit to submitted rows, including quality checks.",
    value: batches.length + " batches · " + batches.reduce((n, b) => n + b.submitted_count, 0) + " submitted rows",
    proof: [],
    link: "View verified answers",
    url: "#/cert/" + cid,
  };
  const settled: Entry = {
    title: "Settlement recorded",
    kind: "Saved contract state",
    value: formatMec(report.paid_umec) + " paid",
    detail:
      "Finalized rounds record payment totals including eligible quality rows. The saved ledger and receipts support this total. The pack does not prove each individual transfer.",
    proof: [],
    url: "#/benchmark/" + cid,
    link: "Inspect the ledger",
  };
  const closed = tx(
    "Certificate issued",
    "The campaign closed with its quality key revealed. The certificate commits to the dataset root and paid preference count.",
    "close_campaign",
    cid === 7 ? 5741243 : 5741061,
  );
  const exportStep: Entry = {
    title: "Dataset reconstructed",
    kind: "Browser verification",
    value: file.count + " paid " + (file.count === 1 ? "preference" : "preferences"),
    detail:
      "Rebuild the original JSONL without rejected work or quality questions. Its SHA-256 digest identifies the exact bytes.",
    proof: [],
    url: cid === 7 ? "#/playground" : "#/benchmark/8",
    link: cid === 7 ? "Open Developer Playground" : "Get the verified file",
  };
  const start = tx(
    "Escrow funded",
    "A requester commits the task set and locks testnet MEC for reviewer rewards.",
    "create_campaign",
    cid === 7 ? 5738894 : 5739487,
  );
  const steps: Entry[] =
    cid === 7
      ? [
          start,
          tx(
            "Two IDs enrolled",
            "Two simulated IDs met the contract’s native DID check. Each reserved one seat and registered a session key.",
            "enroll_for",
            5738898,
            5738906,
          ),
          tx(
            "Second seat refused",
            "The recorded attempts cover an insufficient verification level and a duplicate seat. Neither added a reviewer.",
            "enroll_for",
            5738913,
            5738916,
          ),
          signed,
          settled,
          closed,
          exportStep,
          {
            title: "Release decision",
            kind: "Retrospective review",
            value: qualityReview(d).manifest.recommendation,
            detail:
              "Three prompts split. The meeting summary accounts for the entire 5–3 lead. This local recommendation was made after voting.",
            proof: [],
            url: "#/quality",
            link: "Review the exclusions",
          },
        ]
      : [
          start,
          tx(
            "Worker enrolled",
            "One simulated ME ID registered a signing key for this separate evaluation.",
            "enroll_for",
            5739490,
          ),
          signed,
          tx(
            "Two rows challenged",
            "The requester posted a bond to challenge two rows of a five-row batch during the review window.",
            "challenge_batch",
            5739502,
          ),
          tx(
            "Challenge upheld",
            "The ruling excluded the entire batch. No payment or training preferences came from it. The demo requester and arbiter share an address.",
            "resolve",
            5739506,
          ),
          settled,
          closed,
          exportStep,
        ];
  return steps;
}
export function Timeline({ params }: { params: string[] }) {
  const cid = params[0] === "8" ? 8 : 7;
  const data = useMemo(() => recorded(cid), [cid]);
  const steps = useMemo(() => journey(data), [data]);
  const n = Number(params[1] || 0);
  const index = Number.isInteger(n) && n >= 0 && n < steps.length ? n : 0;
  const current = steps[index];
  const detail = useRef<HTMLElement>(null);
  const direct = params[1] !== undefined;
  useEffect(() => {
    if (direct && window.matchMedia("(max-width:760px)").matches) detail.current?.scrollIntoView();
  }, [index, cid, direct]);
  const href = (i: number) => "#/timeline/" + cid + "/" + i;
  return (
    <div className="review tl">
      <div className="r-tools">
        <a href="#/evidence">← Evidence library</a>
        <a href="#/submission">Submission guide ↗</a>
      </div>
      <div className="eyebrow">Saved ME Hub testnet evidence · {PINNED.chainId}</div>
      <h1>Evidence timeline</h1>
      <p className="r-lead">
        Follow one campaign from funding to delivery. Each step identifies its source. The dispute belongs to a separate
        campaign.
      </p>
      <div className="px-tabs">
        {[7, 8].map((c) => (
          <a key={c} aria-current={c === cid ? "page" : undefined} href={"#/timeline/" + c}>
            {c === 7 ? "07 · Signed preferences" : "08 · Upheld dispute"}
          </a>
        ))}
      </div>
      <div className="tl-grid">
        <nav aria-label="Evidence stages">
          {steps.map((s, i) => (
            <a key={s.title} aria-current={i === index ? "step" : undefined} href={href(i)}>
              <span>0{i + 1}</span>
              {s.title}
            </a>
          ))}
        </nav>
        <article ref={detail} className="r-card" aria-live="polite">
          <div className="eyebrow">
            Campaign 0{cid} · Step {index + 1} of {steps.length}
          </div>
          <h2>{current.title}</h2>
          <p>{current.detail}</p>
          <div className="tl-fact">
            <span>
              <Layers3 size={16} />
              {current.kind}
            </span>
            <b>{current.value}</b>
          </div>
          {current.proof.map((rec) => (
            <div key={rec.hash} className="tl-receipt">
              <div className="r-heading">
                <b>{rec.title}</b>
                <span className={rec.code ? "tl-refused" : "tl-pass"}>
                  {rec.code ? "Refused" : "Succeeded"} · Code {rec.code}
                </span>
              </div>
              <a href={PINNED.lcd + "/cosmos/tx/v1beta1/txs/" + rec.hash} target="_blank" rel="noreferrer">
                Block {rec.height} · ME transaction JSON <ExternalLink size={14} />
              </a>
              <code>{rec.hash}</code>
            </div>
          ))}
          {!current.proof.length && (
            <>
              <code className="tl-digest">
                {current.title === "Dataset reconstructed"
                  ? "JSONL SHA-256 · " + data.file.digest
                  : "Dataset root · " + data.report.dataset_root}
              </code>
              <a href={current.url}>{current.link} ↗</a>
            </>
          )}
          <p className="r-note">
            <CheckCircle2 size={15} />{" "}
            {current.action
              ? "Inclusion and execution code checked against saved block roots. Descriptions come from the run log."
              : "Reconstructed from verified records. This step has no separate transaction proof."}
          </p>
          <div className="r-bottom">
            {index > 0 ? (
              <a href={href(index - 1)}>← Previous</a>
            ) : (
              <a href={"#/benchmark/" + cid}>Live benchmark ↗</a>
            )}
            {index < steps.length - 1 ? (
              <a className="button" href={href(index + 1)}>
                Next step <ArrowRight />
              </a>
            ) : (
              <a className="button" href={"#/timeline/" + (cid === 7 ? 8 : 7)}>
                Campaign {cid === 7 ? 8 : 7} <ArrowRight />
              </a>
            )}
          </div>
        </article>
      </div>
      <section className="r-card">
        <h2>Why Meta Earth?</h2>
        <WhyME />
      </section>
    </div>
  );
}
