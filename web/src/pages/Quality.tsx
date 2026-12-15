import { useMemo, useState } from "react";
import { ArrowRight, CheckCircle2, Download, Pause, Play, ShieldCheck } from "lucide-react";
import { qualityReview, reasons } from "@humanloop/proofs/quality";
import { recorded } from "@humanloop/proofs/study";
import { makePack } from "@humanloop/proofs/pack";
import "./quality.css";

export function saveFile(name: string, data: Uint8Array | string, type = "application/octet-stream") {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([data], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

type Dataset = ReturnType<typeof recorded>;
type Analysis = ReturnType<typeof qualityReview>;
export function Example({ review, compact = false }: { review: Analysis; compact?: boolean }) {
  const [ran, setRan] = useState(false);
  const check = review.manifest.prompts.find((p) => p.example)?.example;
  if (!check) return null;
  if (compact)
    return (
      <div className="tour-example">
        <div>
          <b>Can a signed answer be wrong?</b>
          <button className="ghost" onClick={() => setRan(!ran)}>
            {ran ? (
              "Reset example"
            ) : (
              <>
                <Play size={14} />
                Run example
              </>
            )}
          </button>
        </div>
        <p role="status">
          <code>largest([{check.input.join(", ")}])</code>
          {ran ? (
            <strong>
              {" "}
              Returned {check.actual} · Expected {check.expected}
            </strong>
          ) : (
            " · Test an all-negative list"
          )}
        </p>
        <details>
          <summary>Inspect the signed Python answer · Row {check.line}</summary>
          <pre>{review.rows[check.line - 1].chosen}</pre>
          <p>
            Starting at zero ignores every negative input. The browser uses a fixed calculation and never executes
            dataset text.
          </p>
        </details>
      </div>
    );
  return (
    <div className="q-example">
      <div>
        <div className="eyebrow">Signed choice · Row {check.line}</div>
        <h3>Does this function find the maximum?</h3>
        <p>
          Test an all-negative list. The example follows a fixed calculation in the browser. Uploaded code never runs.
        </p>
        <button className="ghost" onClick={() => setRan(!ran)}>
          {ran ? (
            "Reset example"
          ) : (
            <>
              <Play size={15} />
              Run example
            </>
          )}
        </button>
      </div>
      <div className="q-terminal">
        <pre>{review.rows[check.line - 1].chosen}</pre>
        <div>largest([{check.input.join(", ")}])</div>
        <div role="status">
          {ran ? (
            <>
              <b>Returned {check.actual}</b> · Expected {check.expected}
              <br />
              The initial zero beats every negative input.
            </>
          ) : (
            "Ready to test"
          )}
        </div>
      </div>
    </div>
  );
}
export function Decision({ review }: { review: Analysis }) {
  const m = review.manifest;
  return (
    <div className="r-board q-decision">
      <div className="board-top">
        <b>
          <Pause size={18} fill="currentColor" /> {m.recommendation}
        </b>
        <span>Retrospective · Campaign 7</span>
      </div>
      <div className="q-outcome">
        <span>
          <ShieldCheck />
          {m.source_rows} signed votes
        </span>
        <span>{m.queued_prompts} prompts to review</span>
        <span>
          {m.subset_rows} of {m.source_rows} rows retained
        </span>
      </div>
      <p>
        Three of four prompts split evenly. The meeting summary accounts for Model A’s entire 5–3 lead. Collect
        independent reviews before choosing a model.
      </p>
    </div>
  );
}

function Queue({ data, review }: { data: Dataset; review: Analysis }) {
  const [filter, setFilter] = useState("Review queue");
  const prompts = review.manifest.prompts;
  const options = ["Review queue", "Split votes", "Wallet safety", "Retained", "All"];
  const list = prompts.filter((p) =>
    filter === "Review queue"
      ? !p.keep
      : filter === "Split votes"
        ? p.flags.includes("split")
        : filter === "Wallet safety"
          ? p.flags.includes("sensitive")
          : filter === "Retained"
            ? p.keep
            : true,
  );
  const [id, setId] = useState("");
  const item = list.find((p) => p.task_id === id) ?? list[0];
  const replies = data.evidence.bundle.items.find((i) => i.task_id === item?.task_id)?.item as
    | { responses: { id: string; text: string }[] }
    | undefined;
  return (
    <section className="r-card">
      <div className="r-heading">
        <h2>Inspect the decisions</h2>
        <span className="r-source">
          {list.length} of {prompts.length} prompts
        </span>
      </div>
      <p className="r-note">
        A prompt can have several flags. The two reviewers disagreed on all three prompts in the queue.
      </p>
      <div className="review-options">
        {options.map((name) => (
          <button
            key={name}
            className="ghost"
            aria-pressed={filter === name}
            onClick={() => {
              setFilter(name);
              setId("");
            }}
          >
            {name}
          </button>
        ))}
      </div>
      {item && (
        <div className="q-queue">
          <div>
            {list.map((p) => (
              <button className="q-item" key={p.task_id} aria-pressed={p === item} onClick={() => setId(p.task_id)}>
                <small>{p.keep ? "Retained" : p.flags.map((f) => reasons[f]).join(" · ")}</small>
                {p.prompt}
              </button>
            ))}
          </div>
          <div className="q-response" aria-live="polite">
            <div className="eyebrow">Original rows {item.lines.join(", ")}</div>
            <h3>{item.prompt}</h3>
            {item.flags.includes("sensitive") && (
              <p className="q-warning">
                Safety review required. One response gives unsafe advice. Never disclose a recovery phrase.
              </p>
            )}
            {replies?.responses.map((r) => (
              <article key={r.id}>
                <strong>
                  {r.id} · {item.votes[r.id]} {item.votes[r.id] === 1 ? "vote" : "votes"}
                </strong>
                <pre>{r.text}</pre>
              </article>
            ))}
            <p>
              {item.keep
                ? "Both signed choices agree. Retained for inspection. Unanimity does not prove correctness."
                : "All rows for this prompt are set aside. Ask an independent reviewer to resolve the disagreement."}
            </p>
          </div>
        </div>
      )}
    </section>
  );
}

export function QualityPage() {
  const data = useMemo(() => recorded(7), []);
  const review = useMemo(() => qualityReview(data), [data]);
  const m = review.manifest;
  const name = "humanloop-campaign-7";
  return (
    <div className="review quality">
      <div className="r-tools">
        <a href="#/judge">← Judge Mode</a>
        <a href="#/benchmark/7">Live benchmark ↗</a>
      </div>
      <div className="eyebrow">Campaign 07 · Saved testnet example</div>
      <h1>Dataset quality review</h1>
      <p className="r-lead">
        Eight paid preferences from two simulated ME IDs passed verification. Inspect what the reviewers chose before
        using those answers.
      </p>
      <Decision review={review} />
      <div className="q-stats">
        {(
          [
            ["split", "Split decisions"],
            ["incorrect", "Failed example"],
            ["sensitive", "Safety review"],
          ] as const
        ).map(([key, label]) => (
          <div key={key}>
            <b>{m.prompts.filter((p) => p.flags.includes(key)).length}</b>
            {label}
          </div>
        ))}
        <div>
          <b>{m.prompts.filter((p) => p.keep).length}</b>Unanimous prompt
        </div>
      </div>
      <section className="r-card">
        <Example review={review} />
      </section>
      <Queue review={review} data={data} />
      <section className="r-card">
        <div className="eyebrow">Local review policy · v1</div>
        <h2>Keep the original evidence intact</h2>
        <p>
          Keep every row of a prompt only when at least two votes agree unanimously and no check flags it. Flag wallet
          recovery terms and the exact Python example above. These limited checks can miss harmful or incorrect answers.
        </p>
        <div className="duo">
          {[false, true].map((subset) => (
            <section className="q-download" key={String(subset)}>
              <b>
                <CheckCircle2 size={17} />
                {subset ? "Derived subset · 2 rows" : "Verified original · 8 rows"}
              </b>
              <p>
                {subset
                  ? "One prompt for inspection. Six rows set aside. This file has no separate certificate."
                  : "The complete paid export matches the reconstructed signed choices."}
              </p>
              <small>SHA-256</small>
              <code>{subset ? m.subset_sha256 : m.source_sha256}</code>
              <button
                className="ghost"
                onClick={() =>
                  saveFile(name + (subset ? "-subset" : "") + ".jsonl", subset ? review.jsonl : data.file.jsonl)
                }
              >
                <Download size={15} />
                {subset ? "Download subset" : "Download original"}
              </button>
            </section>
          ))}
        </div>
        <div className="r-steps">
          <button
            onClick={() => saveFile(name + "-quality.json", JSON.stringify(m, null, 2) + "\n", "application/json")}
          >
            <Download size={16} />
            Quality report &amp; manifest
          </button>
          <button className="ghost" onClick={() => saveFile(name + ".zip", makePack(data.evidence), "application/zip")}>
            Original proof ZIP
          </button>
          <a href="#/lab">
            Compare in Training Lab <ArrowRight size={14} />
          </a>
        </div>
        <p className="r-note">
          The report lists the original line numbers, flags, votes and both digests. The certificate covers the original
          preferences. This review was added after voting.
        </p>
      </section>
    </div>
  );
}
