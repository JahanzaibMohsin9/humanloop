import { useLayoutEffect, useEffect, useState, useMemo, useRef, Component, type ReactNode } from "react";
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
  Maximize2,
  Minimize2,
  Vote,
} from "lucide-react";
import { verifyBundle, type TrainingRow } from "@humanloop/proofs";
import { makePack, checkPack } from "@humanloop/proofs/pack";
import { Decision, Example, saveFile } from "./Quality";
import { qualityReview } from "@humanloop/proofs/quality";
import {
  recorded,
  fitVerified,
  contributions,
  score,
  edits,
  experiment,
  type Edit,
  examples,
} from "@humanloop/proofs/study";
import { PINNED } from "../network";
import { formatMec, short } from "../api";
import "./review.css";
import { WhyME } from "./Timeline";
import "./tour.css";

type Dataset = ReturnType<typeof recorded>;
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
  const run = (content: string, subset = false) => {
    setModel(undefined);
    setBlocked("");
    try {
      const next = fitVerified(data.report.campaign, content, subset);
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
  const comparison = useMemo(() => {
    if (compact || !model || data.report.campaign !== 7) return null;
    const other = fitVerified(7, input, !model.subset);
    return model.subset ? [other, model] : [model, other];
  }, [compact, model, input, data]);
  const matched = model?.folds.reduce((n, f) => n + f.matched, 0) ?? 0;
  const tied = model?.folds.reduce((n, f) => n + f.tied, 0) ?? 0;
  return (
    <div className="training">
      {!compact && data.report.campaign === 7 && (
        <div className="review-options" aria-label="Training data" role="group">
          <button className="ghost" aria-pressed={!model?.subset} onClick={() => run(input)}>
            Original · 8 rows
          </button>
          <button className="ghost" aria-pressed={!!model?.subset} onClick={() => run(input, true)}>
            Derived subset · 2 rows
          </button>
          <a href="#/quality">Review exclusions ↗</a>
        </div>
      )}
      <div className="r-file">
        <FileCheck2 />
        <div>
          <b>
            {source} · #{data.report.campaign}
          </b>
          <small>Original SHA-256 · {short(data.file.digest, 9)}</small>
        </div>
        <button onClick={() => run(input, model?.subset)}>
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
                    const content = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
                      await f.arrayBuffer(),
                    );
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
          {model && !compact && (
            <div className="q-lab">
              {comparison && (
                <div className="q-compare" aria-label="Scores across datasets">
                  {comparison.map((m) => (
                    <span key={m.digest}>
                      {m.subset ? "Derived" : "Original"} · {m.count} rows
                      <b>
                        A {score(m.weights, a)} / B {score(m.weights, b)}
                      </b>
                    </span>
                  ))}
                  <span>
                    Holdout prompts
                    <b>
                      {comparison[0].folds.length} original · {comparison[1].folds.length} derived
                    </b>
                  </span>
                </div>
              )}
              <div className="duo">
                {[a, b].map((text, i) => {
                  const terms = contributions(model.weights, text);
                  return (
                    <div key={i}>
                      <b>
                        Reply {i ? "B" : "A"} · {scores[i]} pts
                      </b>
                      <div className="q-tags">
                        {terms.length
                          ? terms.map((t) => (
                              <span key={t.word} className={t.weight < 0 ? "minus" : ""}>
                                {t.word} {t.weight > 0 ? "+" : ""}
                                {t.weight}
                              </span>
                            ))
                          : "No weighted words"}
                      </div>
                    </div>
                  );
                })}
              </div>
              <p className="r-note">
                Add the highlighted weights to reproduce each score. Repeated words count once. Equal scores produce a
                tie.
              </p>
              {model.folds.length > 0 ? (
                <>
                  <h3>Held-out choices</h3>
                  {(
                    [
                      ["Baseline", [0, 0, model.count]],
                      ["Trained", [matched, model.count - matched - tied, tied]],
                    ] as const
                  ).map(([label, nums]) => (
                    <div className="q-bar" key={String(label)}>
                      <b>{String(label)}</b>
                      <div>
                        {nums.map((v, j) => (
                          <span key={j} style={{ width: (100 * v) / model.count + "%" }}>
                            {v || ""}
                          </span>
                        ))}
                      </div>
                    </div>
                  ))}
                  <div className="q-key">
                    <span>Matched</span>
                    <span>Missed</span>
                    <span>Tied</span>
                  </div>
                  <p className="r-note">
                    The baseline gives every word zero weight. Each test leaves out all votes for one prompt, then
                    predicts those choices from the other prompts. The editable replies use all selected rows.
                  </p>
                </>
              ) : null}
              <p className="q-warning">
                {model.subset
                  ? "Only the meeting summary remains. One prompt cannot support a holdout. The two original votes agree, so the word weights are unchanged after removing the three offsetting splits."
                  : "This small, scripted sample cannot establish a gain in assistant quality."}
              </p>
            </div>
          )}
          {model && (
            <div className="r-feedback" role="status">
              <CheckCircle2 />
              {model.subset ? (
                <>
                  Trained on {model.count} derived pairs · SHA-256 {short(model.digest, 9)}
                </>
              ) : (
                <>
                  Trained on {model.count} verified pairs. {matched} held-out votes matched,{" "}
                  {model.count - matched - tied} missed, {tied} tied.
                </>
              )}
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
              {model.folds.length > 0 && (
                <details className="review-detail" open>
                  <summary>Held-out results by prompt</summary>
                  <p>
                    Every vote on one prompt is left out before fitting each fold. The untrained baseline ties every
                    pair. The model above uses the full file for interactive scoring.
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
              )}
              <details className="review-detail">
                <summary>Learned word weights</summary>
                <p>
                  Each unique word in a chosen reply earns one point. A rejected reply subtracts one. Repeated words in
                  a reply count once. Zero weights are hidden.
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
              </details>
              <button
                className="ghost q-weights-export"
                onClick={() =>
                  saveFile(
                    "reranker-" + model.cid + (model.subset ? "-subset" : "") + ".json",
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
      <div className="r-card">
        <div className="eyebrow">Reproduce locally</div>
        <h2>Use the signed rows in Python</h2>
        <p>
          Check a ZIP and JSONL together, reconstruct the subset, then try an optional training exercise with 240
          synthetic examples.
        </p>
        <div className="r-steps">
          <a className="button" href="/HumanLoop.ipynb" download>
            <Download size={16} />
            Download notebook
          </a>
          <a href="#/playground">Open Developer Playground ↗</a>
        </div>
      </div>
      <p className="r-note">
        Campaign 8 has only one paid preference and cannot support prompt holdouts.{" "}
        <a href="#/benchmark/8">Review its dispute ↗</a>
      </p>
    </div>
  );
}

// Display labels for the four pinned prompts, independent of tally order.
const promptTitles: Record<string, string> = {
  "04ac18fa": "Python function",
  "69d51b8b": "Merkle tree",
  be979157: "Meeting summary",
  eb044072: "Wallet safety",
};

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
    title: "Can one ME ID take a second seat?",
    lead: "The contract checks ME ID eligibility before enrollment. One ID gets one seat per campaign and can answer several prompts.",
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
    lead: "Fit a word-based reranker, then edit a row and retry. Only the original training file should pass.",
  },
  {
    name: "Release decision",
    icon: FileDown,
    title: "Would you ship Model A?",
    lead: "The signatures check out. Two simulated testnet IDs cast these scripted votes.",
  },
];
export function Judge({ offline = false }: { offline?: boolean }) {
  const [step, setStep] = useState(0);
  const [done, setDone] = useState<number[]>([]);
  const [issue, setIssue] = useState("");
  const [busy, setBusy] = useState(false);
  const [inspect, setInspect] = useState(false);
  const [focus, setFocus] = useState(false);
  useEffect(() => {
    if (!focus) return;
    const exit = (event: KeyboardEvent) => {
      if (event.key === "Escape") setFocus(false);
    };
    window.addEventListener("keydown", exit);
    return () => window.removeEventListener("keydown", exit);
  }, [focus]);
  const [downloaded, setDownloaded] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const data = useMemo(() => recorded(7), []);
  const dispute = useMemo(() => recorded(8), []);
  const { report: r, evidence, records } = data;
  const completed = done.includes(step);
  const add = (id: number) => setDone((old) => (old.includes(id) ? old : [...old, id]));
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, [step]);
  const move = (n: number) => {
    if (n === 6) add(6);
    setStep(n);
    setIssue("");
  };
  const act = async () => {
    setBusy(true);
    setIssue("");
    try {
      const bytes = makePack(evidence);
      const checked = await checkPack(bytes, PINNED, undefined, new TextEncoder().encode(data.file.jsonl));
      if (checked.digest !== data.file.digest) throw Error("Digest mismatch");
      if (step === 6) {
        saveFile("humanloop-campaign-7.zip", bytes, "application/zip");
        setDownloaded(true);
      }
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
  const review = useMemo(() => qualityReview(data), [data]);
  const canAdvance = completed || step === 0;
  return (
    <div className="review tour" data-focus={focus} data-step={step}>
      <div className="r-heading">
        <div>
          <div className="eyebrow">HumanLoop · Guided review</div>
          <h1>{(offline || focus) && "HumanLoop · "}Judge Mode</h1>
        </div>
        <div className="tour-tools">
          {!offline && !focus && <a href="#/timeline">Evidence timeline ↗</a>}
          <div className="r-source">
            <span /> Recorded testnet · 14 Dec 2026
          </div>
          <button
            className="ghost tour-toggle"
            aria-pressed={focus}
            onClick={() => {
              window.scrollTo(0, 0);
              setFocus(!focus);
            }}
            title={focus ? "Exit focus view (Esc)" : "Hide the site navigation for presenting"}
          >
            {focus ? (
              <>
                <Minimize2 />
                Exit focus
              </>
            ) : (
              <>
                <Maximize2 />
                Focus view
              </>
            )}
          </button>
        </div>
      </div>
      <div className="guide">
        <aside className="r-side">
          <div>
            <b>Step {step + 1} of 7</b>
            {done.length === 7 ? (
              <small className="tour-complete">
                <CheckCircle2 size={15} />
                Complete
              </small>
            ) : (
              <small>≈ 2 min</small>
            )}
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
          {!offline && !focus && (
            <a href="/judge-offline.html" download>
              <Download size={16} /> Save offline tour
            </a>
          )}
        </aside>
        <section className="r-card r-stage">
          <div className="stage-content" key={step}>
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
                <div className="tour-prompts" aria-label="Votes by prompt">
                  {review.manifest.prompts.map((p) => (
                    <div key={p.task_id} data-split={p.flags.includes("split")} title={p.prompt}>
                      {promptTitles[p.task_id.slice(0, 8)] ?? p.prompt}
                      <b>
                        A {p.votes["model-a"]} · B {p.votes["model-b"]}
                      </b>
                    </div>
                  ))}
                </div>
                <p className="r-note">
                  The sample is too small to recommend a release. The next step shows how a single edit can turn the
                  lead into a tie.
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
                <details className="review-detail">
                  <summary>Why Meta Earth? Compare five scenarios</summary>
                  <WhyME offline={offline} />
                </details>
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
                      <span
                        key={i}
                        className={completed ? "refused" : batch.challenge?.rows.includes(i) ? "questioned" : ""}
                      >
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
                <Decision review={review} />
                <Example review={review} compact />
                <div className="r-steps">
                  {!offline && (
                    <a className="button" href="#/quality">
                      Inspect disagreements <ArrowRight size={16} />
                    </a>
                  )}
                  <button className="ghost" onClick={act} disabled={busy}>
                    <Download />
                    {downloaded ? "Download again" : "Download proof pack"}
                  </button>
                  {!offline && <a href="#/evidence">Review another dataset ↗</a>}
                </div>
                <details className="review-detail" open={inspect} onToggle={(ev) => setInspect(ev.currentTarget.open)}>
                  <summary>Reproduce the check offline</summary>
                  <p>
                    Use a trusted checkout, Node 24 and npm ci. Saved checks rely on the checkout’s pinned state and
                    block roots.
                  </p>
                  <code>npm run verify -- --file humanloop-campaign-7.zip</code>
                  {!offline && (
                    <p>
                      <a href="#/playground">Try the Developer Playground ↗</a>
                    </p>
                  )}
                </details>
              </>
            )}
            {issue && <div role="alert">{issue}</div>}
          </div>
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
                  setDownloaded(false);
                  setInspect(false);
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
        {focus ? (
          "Meta Earth · Simulated testnet identities · Saved evidence · No wallet needed"
        ) : offline ? (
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
