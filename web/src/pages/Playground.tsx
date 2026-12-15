import { useEffect, useMemo, useState } from "react";
import { Check, Code2, Copy, Download, FileCheck2, FileWarning, Play, Upload, Terminal } from "lucide-react";
import { recorded } from "@humanloop/proofs/study";
import { makePack } from "@humanloop/proofs/pack";
import { saveFile } from "./Quality";
import type { verifyInput } from "./playground.worker";
import { short } from "../api";

const choices = ["Original", "Delete a row", "Edit an answer", "Your files"] as const;
type Choice = (typeof choices)[number];
type Result = Awaited<ReturnType<typeof verifyInput>>;
const sampleName = "humanloop-campaign-7";
const snippet = `from humanloop import verify_and_load

dataset = verify_and_load(
    "humanloop-campaign-7.zip",
    "humanloop-campaign-7.jsonl"
)
print(dataset.preference_count)
print(dataset.manifest["recommendation"])`;

function Source() {
  const [copied, setCopied] = useState("");
  return (
    <div className="px-code">
      <div className="px-header">
        <b>
          <Code2 /> Python example
        </b>
        <button
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(snippet);
              setCopied("Copied");
            } catch {
              setCopied("Select the code to copy");
            }
            setTimeout(() => setCopied(""), 2500);
          }}
          aria-label="Copy Python example"
        >
          {copied === "Copied" ? <Check /> : <Copy />}
          {copied || "Copy"}
        </button>
      </div>
      <pre>
        <code>{snippet}</code>
      </pre>
    </div>
  );
}

export function Playground() {
  const sample = useMemo(() => {
    const data = recorded(7);
    return { pack: makePack(data.evidence), file: data.file };
  }, []);
  const [choice, setChoice] = useState<Choice>("Original");
  const [zip, setZip] = useState<File>();
  const [jsonl, setJsonl] = useState<File>();
  const [state, setState] = useState<Result | string>("Checking files…");
  const [retry, setRetry] = useState(0);
  const local = choice === "Your files";
  const input = useMemo(() => {
    const src = sample.file.jsonl;
    if (choice === "Delete a row") return src.slice(src.indexOf("\n") + 1);
    if (choice === "Edit an answer")
      return src.replace("The meeting is now on Thursday", "The meeting is now on Friday");
    return src;
  }, [choice, sample]);

  useEffect(() => {
    if (local && !(zip && jsonl)) {
      setState("Choose both original files to run the check.");
      return;
    }
    if (local && (zip!.size > 32 * 1024 * 1024 || jsonl!.size > 5_000_000)) {
      setState("Choose a ZIP up to 32 MiB and a JSONL up to 5 MB.");
      return;
    }
    setState("Checking files…");
    const worker = new Worker(new URL("./playground.worker.ts", import.meta.url), { type: "module" });
    let active = true;
    const finish = (result: Result | string) => {
      if (active) setState(result);
      active = false;
      worker.terminate();
      clearTimeout(timer);
    };
    const timer = setTimeout(() => finish("Verification timed out. No rows imported."), 30000);
    worker.onmessage = (e) => finish(e.data);
    worker.onerror = () => finish("Verification worker unavailable. No rows imported.");
    (async () => {
      const pack = local ? new Uint8Array(await zip!.arrayBuffer()) : sample.pack;
      const training = local ? new Uint8Array(await jsonl!.arrayBuffer()) : new TextEncoder().encode(input);
      if (active) worker.postMessage({ pack, training });
    })().catch(() => finish("Unable to read local files. No rows imported."));
    return () => {
      active = false;
      clearTimeout(timer);
      worker.terminate();
    };
  }, [choice, zip, jsonl, retry, input, local, sample]);
  const result = typeof state === "string" ? null : state;
  const review = result?.ok ? result.review : null;
  const ready = !local || !!(zip && jsonl);
  return (
    <div className="review px-page">
      <div className="r-tools">
        <a href="#/submission">← Submission guide</a>
        <a href="#/timeline">Evidence timeline ↗</a>
      </div>
      <div className="eyebrow">Buyer integration · No wallet</div>
      <h1>Developer Playground</h1>
      <p className="r-lead">
        Verify a proof ZIP against the exact training file. Change one reply or remove a row to see what an importer
        must reject.
      </p>
      <div className="px-tabs" role="group" aria-label="Input scenario">
        {choices.map((name, i) => (
          <button
            key={name}
            aria-pressed={choice === name}
            onClick={() => {
              if (choice !== name) {
                if (local) {
                  setZip(undefined);
                  setJsonl(undefined);
                }
                setState("Checking files…");
                setChoice(name);
              }
            }}
          >
            {i === 3 ? <Upload /> : <span aria-hidden="true">0{i + 1}</span>}
            {name}
          </button>
        ))}
      </div>
      <div className="px-grid">
        <section className="r-card px-input">
          <div className="eyebrow">Input · {local ? "Local files" : "Campaign 07"}</div>
          <h2>
            {local
              ? "Check your export"
              : choice === "Original"
                ? "Untouched delivery"
                : choice === "Delete a row"
                  ? "One missing vote"
                  : "A changed reply"}
          </h2>
          {local ? (
            <>
              <p>
                Use a canonical proof pack and its original JSONL from a saved campaign (3, 4, 7, 8 or 11). Files stay
                on this device.
              </p>
              <label>
                Proof pack · ZIP
                <input
                  type="file"
                  accept=".zip"
                  onChange={(e) => {
                    setState("Checking files…");
                    setZip(e.target.files?.[0]);
                  }}
                />
              </label>
              <label>
                Training data · JSONL
                <input
                  type="file"
                  accept=".jsonl"
                  onChange={(e) => {
                    setState("Checking files…");
                    setJsonl(e.target.files?.[0]);
                  }}
                />
              </label>
            </>
          ) : (
            <>
              <p>
                {choice === "Original"
                  ? "Two simulated testnet identities submitted eight paid preferences. Start with the files the buyer would receive."
                  : choice === "Delete a row"
                    ? "The first row was removed. The original proof ZIP still commits to all eight votes."
                    : "One preferred reply now says Friday instead of Thursday. The row count stays the same."}
              </p>
              <div className="px-files">
                {[".zip", ".jsonl"].map((ext) => (
                  <div key={ext}>
                    <FileCheck2 />
                    <span>{sampleName + ext}</span>
                    <b>{ext === ".zip" ? "Original" : input.split("\n").length - 1 + " rows"}</b>
                  </div>
                ))}
              </div>
              <div className="px-diff">
                {choice === "Original" ? (
                  <>SHA-256 · {short(sample.file.digest, 10)}</>
                ) : choice === "Delete a row" ? (
                  <>− Row 1 · omitted</>
                ) : (
                  <>
                    <del>− Thursday</del> <ins>+ Friday</ins>
                  </>
                )}
              </div>
            </>
          )}
          <div className="r-steps">
            <button disabled={!ready || state === "Checking files…"} onClick={() => setRetry((n) => n + 1)}>
              <Play size={14} />
              Run verification
            </button>
            {!local && (
              <button
                className="link"
                onClick={() =>
                  saveFile(
                    choice === "Original" ? sampleName + ".jsonl" : sampleName + "-modified.jsonl",
                    input,
                    "application/x-ndjson",
                  )
                }
              >
                Save this JSONL
              </button>
            )}
          </div>
        </section>
        <section className="px-console" aria-live="polite">
          <div className="px-header">
            <b>
              <Terminal />
              Verifier output
            </b>
            <span>Browser · TypeScript</span>
          </div>
          {result ? (
            <>
              <h2 className={result.ok ? "pass" : "fail"}>
                {result.ok ? (
                  <>
                    <FileCheck2 />
                    Verified original
                  </>
                ) : (
                  <>
                    <FileWarning />
                    Import blocked
                  </>
                )}
              </h2>
              {result.ok ? (
                <>
                  <div className="px-lines">
                    <span>
                      Campaign <b>#{result.review.campaign}</b>
                    </span>
                    <span>
                      Transaction proofs <b>{result.transactions}</b>
                    </span>
                    <span>
                      Verified preferences <b>{result.review.source_rows}</b>
                    </span>
                    <span>
                      Prompts queued <b>{result.review.queued_prompts}</b>
                    </span>
                    <span>
                      Rows set aside <b>{result.review.excluded_rows}</b>
                    </span>
                    <span>
                      Derived rows <b>{result.review.subset_rows}</b>
                    </span>
                  </div>
                  <div className="px-verdict">Local review · {result.review.recommendation}</div>
                </>
              ) : (
                <>
                  <p>{result.error}</p>
                  <div className="px-verdict">0 rows imported · Training stopped</div>
                </>
              )}
              <details>
                <summary>Supplied file digest</summary>
                <code>{result.digest}</code>
              </details>
            </>
          ) : (
            <p role="status">{String(state)}</p>
          )}
        </section>
      </div>
      <div className="px-foot">
        <span>Checks run locally against saved checkpoints. The review is retrospective.</span>
        {review?.campaign === 7 && <a href="#/quality">Inspect exclusions ↗</a>}
        {review && (
          <button
            className="link"
            onClick={() =>
              saveFile(
                "humanloop-campaign-" + review.campaign + "-quality.json",
                JSON.stringify(review, null, 2) + "\n",
                "application/json",
              )
            }
          >
            Save report ↓
          </button>
        )}
      </div>
      <div className="r-card px-grid px-start">
        <div>
          <div className="eyebrow">Run separately · Campaign 07</div>
          <h2>Take the verifier with you</h2>
          <p>
            The browser runs TypeScript. This Python example calls the same verifier with Node 24. Extract the starter,
            keep the inner ZIP intact and run <code>python example.py</code> using Python 3.10+. No package installation
            required.
          </p>
          <div className="r-steps">
            <a className="button" href="/humanloop-starter.zip" download>
              <Download />
              Download starter
            </a>
            <button className="link" onClick={() => saveFile(sampleName + ".zip", sample.pack, "application/zip")}>
              Original proof ZIP ↓
            </button>
          </div>
        </div>
        <Source />
      </div>
      <details className="review-detail">
        <summary>Which JSONL should I use?</summary>
        <p>
          Use the original download from the benchmark, quality review or certificate. The legacy API adds an annotator
          alias. That changes the bytes and the strict verifier rejects it. A derived subset also has its own digest.
          For independent verification use a{" "}
          <a href="https://github.com/JahanzaibMohsin9/humanloop/tree/main/demo/consumer">trusted checkout</a>.
        </p>
      </details>
    </div>
  );
}
