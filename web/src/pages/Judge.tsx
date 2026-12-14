import { useEffect, useState, useMemo, useRef, Component, type ReactNode } from "react";
import {
  ArrowRight,
  ArrowLeft,
  ArrowUpRight,
  ShieldCheck,
  Fingerprint,
  FileDown,
  Check,
  RefreshCw,
  FlaskConical,
  Scale,
  FileCheck2,
  FileWarning,
  LockKeyhole,
  BookOpen,
  Download,
  CheckCircle2,
  Vote,
} from "lucide-react";
import { verifyBundle, type TrainingRow } from "@humanloop/proofs";
import { makePack, checkPack } from "@humanloop/proofs/pack";
import { recorded, fitVerified, score, edits, experiment, type Edit, examples } from "@humanloop/proofs/study";
import { PINNED } from "../network";
import { formatMec, short } from "../api";
import "./review.css";

type Dataset = ReturnType<typeof recorded>;
export function saveFile(name: string, data: Uint8Array | string, type = "application/octet-stream") {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([data], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
export class ReviewBoundary extends Component<{ children: ReactNode }, { error: boolean }> {
  state = { error: false };
  static getDerivedStateFromError() {
    return { error: true };
  }
  render() {
    return this.state.error ? (
      <div role="alert" className="card">
        Could not verify the included evidence. Results are hidden.{" "}
        <button className="ghost" onClick={() => location.reload()}>
          Reload
        </button>
      </div>
    ) : (
      this.props.children
    );
  }
}

export function Integrity({ onPass }: { onPass?: () => void }) {
  const [choice, setChoice] = useState<Edit>();
  const outcome = useMemo(() => (choice ? experiment(choice) : null), [choice]);
  useEffect(() => {
    if (outcome?.blocked) onPass?.();
  }, [outcome]);
  return (
    <div className="tamper">
      <div className="review-options" role="group" aria-label="Local changes">
        {edits.map((x) => (
          <button className="ghost" aria-pressed={choice === x} key={x} onClick={() => setChoice(x)}>
            {x}
          </button>
        ))}
      </div>
      <div className="duo" aria-live="polite">
        <div className="surface">
          <FileWarning />
          <small>Unchecked copy</small>
          <strong>{outcome?.plain ?? "5 – 3 votes"}</strong>
          <span>{choice ? "A reader can still count the altered rows." : "Counts whatever is in the file."}</span>
        </div>
        <div className="surface safe">
          <ShieldCheck />
          <small>Verified pipeline</small>
          <strong>{!outcome ? "5 – 3 votes" : outcome.blocked ? "Import blocked" : "Check failed"}</strong>
          <span>{outcome?.proof ?? "Matches the signed answers."}</span>
        </div>
      </div>
      <p className="r-note">
        {outcome?.detail ?? "Choose an edit above. The experiment runs in this browser on a disposable copy."}{" "}
        {choice && (
          <button className="link" onClick={() => setChoice(undefined)}>
            Restore
          </button>
        )}
      </p>
    </div>
  );
}

function Lab({ data, onPass, compact = false }: { data: Dataset; onPass?: () => void; compact?: boolean }) {
  const [model, setModel] = useState<ReturnType<typeof fitVerified>>();
  const [blocked, setBlocked] = useState("");
  const [input, setInput] = useState(data.file.jsonl);
  const [source, setSource] = useState("Verified JSONL");
  const [a, setA] = useState("The workshop moved from Monday to Friday.");
  const [b, setB] = useState("The workshop is now on Friday.");
  const scores = [a, b].map((t) => (model ? score(model.weights, t) : 0));
  const rank = scores[0] === scores[1] ? "Tie" : scores[0] > scores[1] ? "A first" : "B first";
  const run = (content: string) => {
    setModel(undefined);
    setBlocked("");
    try {
      const next = fitVerified(data.report.campaign, content);
      setModel(next);
      onPass?.();
    } catch (err) {
      setBlocked((err as Error).message);
    }
  };
  const tamper = () => {
    const rows = input.split("\n");
    try {
      const row = JSON.parse(rows[0]);
      row.chosen += " [edited]";
      rows[0] = JSON.stringify(row);
    } catch {
      rows[0] += " [edited]";
    }
    const copy = rows.join("\n");
    setSource("Edited copy");
    setInput(copy);
    run(copy);
  };
  const matched = model?.folds.reduce((n, f) => n + f.matched, 0) ?? 0;
  const tied = model?.folds.reduce((n, f) => n + f.tied, 0) ?? 0;
  return (
    <div className="training">
      <div className="r-file">
        <FileCheck2 />
        <div>
          <b>
            {source} · #{data.report.campaign}
          </b>
          <small>Expected SHA-256 · {short(data.file.digest, 9)}</small>
        </div>
        <button onClick={() => run(input)}>
          <FlaskConical />
          {model ? "Run again" : "Train reranker"}
        </button>
      </div>
      <div className="r-steps">
        <button className="link" onClick={tamper}>
          Edit a row and retry
        </button>
        {source !== "Verified JSONL" && (
          <button
            className="link"
            onClick={() => {
              setInput(data.file.jsonl);
              setSource("Verified JSONL");
              run(data.file.jsonl);
            }}
          >
            Restore and train
          </button>
        )}
        {!compact && (
          <>
            <button
              className="link"
              onClick={() => saveFile("humanloop-campaign-" + data.report.campaign + ".jsonl", data.file.jsonl)}
            >
              Download JSONL
            </button>
            <label className="r-picker">
              Check another copy
              <input
                type="file"
                accept=".jsonl"
                onChange={async (ev) => {
                  const f = ev.target.files?.[0];
                  ev.target.value = "";
                  if (!f) return;
                  setModel(undefined);
                  setBlocked("");
                  try {
                    if (f.size > 5_000_000) throw Error();
                    const content = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await f.arrayBuffer());
                    setInput(content);
                    setSource("Local file");
                    run(content);
                  } catch {
                    setBlocked("Choose a valid UTF-8 file under 5 MB.");
                    setSource("Unreadable file");
                    setInput("");
                  }
                }}
              />
            </label>
          </>
        )}
      </div>
      {blocked ? (
        <div className="r-block" role="alert">
          <LockKeyhole /> {blocked}
        </div>
      ) : (
        <>
          <div className="r-scores" aria-live="polite">
            <span>
              Before training <b>Tie · 0 / 0</b>
            </span>
            <ArrowRight />
            <span>
              {model ? "After training" : "Untrained"}{" "}
              <b>
                {rank} · {scores.join(" / ")}
              </b>
            </span>
          </div>
          <div className="duo">
            {[a, b].map((text, i) => (
              <label className="r-reply" key={i}>
                Reply {i ? "B" : "A"} <b>{scores[i]} pts</b>
                <textarea
                  aria-label={"Reply " + (i ? "B" : "A")}
                  value={text}
                  onChange={(e) => (i ? setB : setA)(e.target.value)}
                  maxLength={1200}
                  rows={3}
                />
              </label>
            ))}
          </div>
          <p className="r-note">
            Edit either example to see how word weights affect rank. These scores measure word overlap only. They cannot
            establish response accuracy.
          </p>
          {model && (
            <div className="r-feedback" role="status">
              <CheckCircle2 />
              Trained on {model.count} verified pairs. {matched} held-out votes matched, {model.count - matched - tied}{" "}
              missed, {tied} tied.
            </div>
          )}
        </>
      )}
      {!compact && (
        <>
          <details className="review-detail">
            <summary>Inspect the {data.file.count} signed preference pairs</summary>
            {data.file.jsonl
              .trim()
              .split("\n")
              .map((line, i) => {
                const row: TrainingRow = JSON.parse(line);
                return (
                  <article key={i}>
                    <b>{row.prompt}</b>
                    <p>Chosen · {row.chosen}</p>
                    <p>Rejected · {row.rejected}</p>
                  </article>
                );
              })}
          </details>
          {model && (
            <>
              <details className="review-detail" open>
                <summary>Held-out results by prompt</summary>
                <p>
                  Every vote on one prompt is left out before fitting each fold. The untrained baseline ties every pair. The
                  model above uses the full file for interactive scoring.
                </p>
                {model.folds.map((f) => (
                  <article key={f.prompt}>
                    {f.prompt}
                    <br />
                    <b>
                      {f.matched} matched · {f.votes - f.matched - f.tied} missed · {f.tied} tied
                    </b>
                  </article>
                ))}
              </details>
              <details className="review-detail">
                <summary>Learned word weights</summary>
                <p>
                  Each unique word in a chosen reply earns one point. A rejected reply subtracts one. Repeated words in a
                  reply count once. Zero weights are hidden.
                </p>
                <div className="r-weights">
                  {[...model.weights]
                    .filter(([, v]) => v !== 0)
                    .map(([w, v]) => (
                      <code key={w}>
                        {w} {v > 0 ? "+" : ""}
                        {v}
                      </code>
                    ))}
                </div>
                <button
                  className="ghost"
                  onClick={() =>
                    saveFile(
                      "reranker-" + model.cid + ".json",
                      JSON.stringify(
                        { ...model, format: "humanloop/word-ranker/v1", weights: Object.fromEntries(model.weights) },
                        null,
                        2,
                      ),
                      "application/json",
                    )
                  }
                >
                  Download weights and results
                </button>
              </details>
            </>
          )}
        </>
      )}
    </div>
  );
}
export function TrainingLab() {
  const [cid, setCid] = useState(7);
  const data = useMemo(() => recorded(cid), [cid]);
  return (
    <div className="review">
      <div className="r-tools">
        <a href="#/judge">← Judge Mode</a>
        <a href="#/evidence">Evidence library ↗</a>
      </div>
      <div className="r-heading">
        <div>
          <div className="eyebrow">Recorded testnet data · Local computation</div>
          <h1>Training Lab</h1>
        </div>
        <select value={cid} aria-label="Training dataset" onChange={(e) => setCid(Number(e.target.value))}>
          {examples
            .filter((n) => n !== 8)
            .map((n) => (
              <option key={n} value={n}>
                Campaign #{n}
              </option>
            ))}
        </select>
      </div>
      <p className="r-lead">
        Train a small word-based reranker on verified preferences. It scores two candidate replies in your browser. This
        illustrates data use without fine-tuning an AI assistant.
      </p>
      <div className="r-card">
        <Lab key={cid} data={data} />
      </div>
      <div className="r-card">
        <h2>What happens to altered data?</h2>
        <Integrity />
      </div>
      <p className="r-note">
        Campaign 8 has only one paid preference and cannot support prompt holdouts.{" "}
        <a href="#/benchmark/8">Review its dispute ↗</a>
      </p>
    </div>
  );
}

const steps = [
  {
    name: "The decision",
    icon: BookOpen,
    title: "Would you ship Model A?",
    lead: "A team has eight signed votes on four prompts. The leading answer looks clear until you inspect the disagreements.",
  },
  {
    name: "Integrity",
    icon: Vote,
    title: "Change the outcome",
    lead: "Alter a local copy. Compare what an unchecked importer would count with what the verifier accepts.",
  },
  {
    name: "ME identity",
    icon: Fingerprint,
    title: "Can one ID vote twice?",
    lead: "A wallet can enroll once per ME ID in each campaign. The contract checks the native DID and required level before admitting a session key.",
  },
  {
    name: "Dispute",
    icon: Scale,
    title: "Follow a disputed batch",
    lead: "In campaign 8 the requester challenged two rows. The arbiter ruled on the whole batch before it could enter the dataset.",
  },
  {
    name: "Verification",
    icon: ShieldCheck,
    title: "Verify the delivery",
    lead: "Rebuild campaign 7 from its signed rows and check the exact training file against the saved certificate and transaction proofs.",
  },
  {
    name: "Training Lab",
    icon: FlaskConical,
    title: "Use the verified votes",
    lead: "Fit a simple word-based reranker. Each distinct word in a chosen reply adds one point, and each in a rejected reply subtracts one. Then try an edited file.",
  },
  {
    name: "Evidence",
    icon: FileDown,
    title: "Take the evidence with you",
    lead: "Keep the original ZIP for independent verification. The evaluation is a scripted demonstration with simulated testnet identities.",
  },
];
export function Judge({ offline = false }: { offline?: boolean }) {
  const [step, setStep] = useState(0);
  const [done, setDone] = useState<number[]>([]);
  const [issue, setIssue] = useState("");
  const [busy, setBusy] = useState(false);
  const [inspect, setInspect] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const data = useMemo(() => recorded(7), []);
  const dispute = useMemo(() => recorded(8), []);
  const { report: r, evidence, records } = data;
  const completed = done.includes(step);
  const add = (id: number) => setDone((old) => (old.includes(id) ? old : [...old, id]));
  const move = (n: number) => {
    setStep(n);
    setIssue("");
    heading.current?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  };
  const act = async () => {
    setBusy(true);
    setIssue("");
    try {
      const bytes = makePack(evidence);
      const checked = await checkPack(bytes, PINNED, undefined, new TextEncoder().encode(data.file.jsonl));
      if (checked.digest !== data.file.digest) throw Error("Digest mismatch");
      if (step === 6) saveFile("humanloop-campaign-7.zip", bytes, "application/zip");
      add(step);
    } catch {
      setIssue("Verification failed. No download was issued.");
    } finally {
      setBusy(false);
    }
  };
  const batch = dispute.evidence.chain.rounds
    .flatMap((x) => x.batches)
    .find((b) => b.challenge?.outcome === "upheld" && b.status === "rejected")!;
  const refused = records.find((rec) => rec.title.includes("Duplicate") && rec.code !== 0)!;
  const chart = r.tally.systems;
  const count = done.filter((n) => n < 6).length;
  const canAdvance = completed || step === 0;
  return (
    <div className="review">
      <div className="r-heading">
        <div>
          <div className="eyebrow">HumanLoop · Guided review</div>
          <h1>Judge Mode</h1>
        </div>
        <div className="r-source">
          <span /> Recorded testnet · 14 Dec 2026
        </div>
      </div>
      <div className="guide">
        <aside className="r-side">
          <div>
            <b>Step {step + 1} of 7</b>
            <small>≈ 2 min</small>
          </div>
          <progress max={7} value={step + 1} aria-label="Tour position" />
          <nav aria-label="Tour steps">
            {steps.map(({ name, icon: Icon }, i) => (
              <button
                key={name}
                disabled={busy}
                aria-label={name}
                className={step === i ? "current" : ""}
                aria-current={step === i ? "step" : undefined}
                onClick={() => move(i)}
              >
                {done.includes(i) ? <CheckCircle2 /> : <Icon />}
                <span>{name}</span>
              </button>
            ))}
          </nav>
          {!offline && (
            <a href="/judge-offline.html" download>
              <Download size={16} /> Save offline tour
            </a>
          )}
        </aside>
        <section className="r-card r-stage">
          <div className="eyebrow">
            {step === 3 ? "Campaign 08" : step === 1 ? "Campaigns 07 + 08" : "Campaign 07"} · {steps[step].name}
          </div>
          <h2 ref={heading} tabIndex={-1}>
            {steps[step].title}
          </h2>
          <p className="r-lead">{steps[step].lead}</p>
          {step === 0 && (
            <>
              <div className="r-board">
                <div className="board-top">
                  <b>Signed preference votes</b>
                  <span>8 votes · 2 ME IDs</span>
                </div>
                {chart.map((s, i) => (
                  <div key={s.id} className={"vote-strip strip" + i}>
                    <span>Model {i ? "B" : "A"}</span>
                    <div>
                      {Array.from({ length: s.shown }, (_, j) => (
                        <i key={j} data-on={j < s.wins} />
                      ))}
                    </div>
                    <b>
                      {s.wins} / {s.shown}
                    </b>
                  </div>
                ))}
                <div className="r-verdict">3 of 4 prompts split evenly. The lead comes from one prompt.</div>
              </div>
              <p className="r-note">
                The sample is too small to recommend a release. The next step shows how a single edit can turn the lead into
                a tie.
              </p>
            </>
          )}
          {step === 1 && <Integrity onPass={() => add(1)} />}
          {step === 2 && (
            <>
              <div className="r-ledger">
                {records
                  .filter((rec) => /enrolled|refused/i.test(rec.title))
                  .slice(0, completed ? 4 : 2)
                  .map((rec) => (
                    <div key={rec.hash}>
                      <b>{rec.title}</b>
                      <span>
                        Block {rec.height} · Code {rec.code}
                      </span>
                    </div>
                  ))}
              </div>
              {!completed ? (
                <button
                  onClick={() => {
                    if (refused?.code) add(2);
                  }}
                >
                  <Fingerprint />
                  Replay duplicate enrollment
                </button>
              ) : (
                <div className="r-feedback">
                  <ShieldCheck />
                  Refused on testnet. The second attempt earned no extra seat.
                </div>
              )}
              <p className="r-note">
                Transaction inclusion and result codes are checked against saved roots. Refusal reasons are recorded
                descriptions.
              </p>
            </>
          )}
          {step === 3 && (
            <>
              <div className="r-board">
                <div className="board-top">
                  <b>{batch.submitted_count} rows submitted</b>
                  <span>{formatMec(batch.value)} proposed</span>
                </div>
                <div className="dispute-rows">
                  {Array.from({ length: batch.submitted_count }, (_, i) => (
                    <span key={i} className={completed ? "refused" : batch.challenge?.rows.includes(i) ? "questioned" : ""}>
                      Row {i + 1}
                      <b>{completed ? "Rejected" : batch.challenge?.rows.includes(i) ? "Flagged" : "Review"}</b>
                    </span>
                  ))}
                </div>
                <div className="r-verdict">
                  {completed
                    ? "Upheld · 0 MEC paid for this batch · 0 training rows"
                    : "Challenge bond · " + formatMec(batch.challenge?.bond ?? 0)}
                </div>
              </div>
              {!completed ? (
                <button onClick={() => add(3)}>
                  <Scale />
                  Reveal ruling
                </button>
              ) : (
                <div className="r-feedback">
                  <Check />
                  One preference from a different batch remains. The demo requester and arbiter share an address.
                </div>
              )}
            </>
          )}
          {step === 4 && (
            <>
              <div className="r-ledger">
                {[
                  "Signed answers and batch receipts",
                  "Quality key and dataset roots",
                  records.length + " transaction inclusion and result proofs",
                  "Exact training JSONL",
                ].map((t) => (
                  <div key={t}>
                    <b>{t}</b>
                    <span>{completed ? "✓ Passed" : "Ready"}</span>
                  </div>
                ))}
              </div>
              <button onClick={act} disabled={busy}>
                <ShieldCheck />
                {busy ? "Verifying…" : completed ? "Verify again" : "Verify proof pack"}
              </button>
              {completed && (
                <p className="r-note" role="status">
                  {verifyBundle(evidence.bundle, evidence.chain).checks.length} dataset checks passed · SHA-256{" "}
                  <code>{short(data.file.digest, 10)}</code>
                </p>
              )}
            </>
          )}
          {step === 5 && <Lab compact data={data} onPass={() => add(5)} />}
          {step === 6 && (
            <>
              <div className="r-board">
                <div className="board-top">
                  <b>{count} of 6 stages completed</b>
                  <span>{data.file.count} verified labels</span>
                </div>
                <div className="r-checklist">
                  {steps.slice(0, 6).map((s, i) => (
                    <button key={s.name} onClick={() => move(i)}>
                      {done.includes(i) ? "✓" : "○"} {s.name}
                    </button>
                  ))}
                </div>
                <div className="r-verdict">
                  Use a trusted checkout with Node 24 and npm ci. Offline checks rely on the repository’s pinned state and
                  block roots.
                </div>
              </div>
              <button onClick={act} disabled={busy}>
                <Download />
                {completed ? "Download again" : "Download proof pack"}
              </button>
              <details className="review-detail" open={inspect} onToggle={(ev) => setInspect(ev.currentTarget.open)}>
                <summary>Reproduce the check offline</summary>
                <code>npm run verify -- --file humanloop-campaign-7.zip</code>
              </details>
              {!offline && (
                <div className="r-steps">
                  <a href="#/evidence">All evidence ↗</a>
                  <a href="#/submission">Submission ↗</a>
                  <a href="#/lab">Full Training Lab ↗</a>
                </div>
              )}
            </>
          )}
          {issue && <div role="alert">{issue}</div>}
          <div className="r-bottom">
            <button className="ghost" disabled={busy || step === 0} onClick={() => move(step - 1)}>
              <ArrowLeft />
              Back
            </button>
            {step < 6 ? (
              <button
                disabled={busy || !canAdvance}
                onClick={() => {
                  if (step === 0) add(0);
                  move(step + 1);
                }}
              >
                {step === 0 ? "Test the votes" : "Continue"}
                <ArrowRight />
              </button>
            ) : (
              <button
                onClick={() => {
                  setDone([]);
                  move(0);
                }}
              >
                <RefreshCw />
                Restart tour
              </button>
            )}
          </div>
        </section>
      </div>
      <p className="r-note">
        {offline ? (
          "This file runs locally. No internet connection or wallet is needed."
        ) : (
          <>
            No wallet needed. All steps use saved records.{" "}
            <a href={"#/benchmark/" + (step === 3 ? 8 : 7)}>
              Check live data <ArrowUpRight size={14} />
            </a>
            <a className="offline-mobile" href="/judge-offline.html" download>
              Save offline tour <Download size={14} />
            </a>
          </>
        )}
      </p>
    </div>
  );
}
