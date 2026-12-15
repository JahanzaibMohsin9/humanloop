import { useEffect, useState } from "react";
import {
  ArrowUpRight,
  ArrowRight,
  CheckCircle2,
  FileArchive,
  RefreshCw,
  ShieldCheck,
  Download,
  ChevronDown,
  Users,
  Clock3,
  Coins,
  ListChecks,
} from "lucide-react";
import {
  readOnChain,
  commitment,
  Declaration,
  changeVote,
  verifyBundle,
  matchesExport,
  AuditBundle,
  OnChain,
} from "@humanloop/proofs";
import { checkPack, preparePack, Evidence } from "@humanloop/proofs/pack";
import { examples, recorded, guidance } from "@humanloop/proofs/study";
import { PINNED } from "../network";
import { Campaign, get, formatMec, short } from "../api";
import { ErrorText, go } from "../App";
import "./benchmark.css";

const percent = (v: number) => +(v * 100).toFixed(1) + "%";
const label = (id: string) => (id === "model-a" ? "Model A" : id === "model-b" ? "Model B" : id);
const save = (name: string, data: string | Uint8Array, type: string) => {
  const a = document.createElement("a");
  a.download = name;
  a.href = URL.createObjectURL(new Blob([data], { type }));
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 20000);
};
type Publication = { declaration: Declaration; decision: string };
async function analyze(e: Evidence, decision = "", offline = false, signal?: AbortSignal) {
  if (e.chain.source?.contract !== PINNED.contract || e.chain.source.chain_id !== PINNED.chainId)
    throw Error("Wrong deployment");
  if (signal?.aborted) throw signal.reason;
  // Signature checks on large campaigns should not block navigation.
  const prepared = await new Promise<ReturnType<typeof preparePack>>((resolve, reject) => {
    const worker = new Worker(new URL("./pack.worker.ts", import.meta.url), { type: "module" });
    const abort = () => {
      worker.terminate();
      reject(signal?.reason);
    };
    const stop = () => {
      worker.terminate();
      signal?.removeEventListener("abort", abort);
    };
    signal?.addEventListener("abort", abort, { once: true });
    worker.onmessage = ({ data }) => {
      stop();
      if (data.error) reject(Error(data.error));
      else resolve(data.result);
    };
    worker.onerror = () => {
      stop();
      reject(Error("Verification worker could not start. Try the offline tour."));
    };
    worker.postMessage(e);
  });
  return { ...prepared, e, decision, offline };
}
type Result = Awaited<ReturnType<typeof analyze>>;
async function live(cid: number, cancel: AbortSignal) {
  const signal = AbortSignal.any([cancel, AbortSignal.timeout(22000)]);
  const chain = await readOnChain(PINNED, cid, (url) => fetch(url, { signal }));
  if (chain.campaign.id !== cid || !chain.certificate)
    throw Error("A closed campaign with a published certificate is required.");
  const path = "/api/campaigns/" + cid;
  const [bundle, terms] = await Promise.all([
    get<AuditBundle>(path + "/audit.json"),
    get<string>("/api/terms/" + chain.campaign.terms_hash),
  ]);
  const pub = commitment(terms) ? (await get<{ publication: Publication | null }>(path + "/evaluation")).publication : null;
  return analyze({ chain, bundle, terms, declaration: pub?.declaration }, pub?.decision, false, cancel);
}

export function Benchmark({ cid }: { cid: number }) {
  const [result, setResult] = useState<Result>();
  const [error, setError] = useState<unknown>();
  const [refresh, setRefresh] = useState(0);
  const [ids, setIds] = useState([7, 11, 8, 3, 4]);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    get<Campaign[]>("/api/campaigns").then(
      (cs) => setIds([...new Set([7, ...cs.filter((c) => c.status === "closed").map((c) => c.cid), cid])]),
      () => {},
    );
  }, [cid]);
  useEffect(() => {
    const controller = new AbortController();
    setError(undefined);
    setResult(undefined);
    (async () => {
      if (!Number.isSafeInteger(cid) || cid < 1) throw Error("Unknown campaign");
      const data =
        saved && examples.includes(cid)
          ? await analyze(recorded(cid).evidence, "", true, controller.signal)
          : await live(cid, controller.signal);
      if (!controller.signal.aborted) setResult(data);
    })().catch((e) => {
      if (!controller.signal.aborted) setError(e);
    });
    return () => controller.abort();
  }, [cid, refresh, saved]);
  return (
    <div className="bench">
      <div className="bench-head">
        <div>
          <div className="eyebrow">Evaluation report · ME testnet</div>
          <h1>Preference benchmark</h1>
        </div>
        <div className="row gap wrap">
          <select aria-label="Choose a certified campaign" value={cid} onChange={(e) => go("/benchmark/" + e.target.value)}>
            {ids.map((id) => (
              <option key={id} value={id}>
                #{id} ·{" "}
                {id === 7
                  ? "Signed comparison"
                  : id === 8
                    ? "Upheld challenge"
                    : id === 11
                      ? "Safety evaluation"
                      : "Dataset " + id}
              </option>
            ))}
          </select>
          <button
            className="ghost"
            aria-label="Refresh live data"
            title="Refresh live data"
            onClick={() => {
              setSaved(false);
              setRefresh((n) => n + 1);
            }}
          >
            <RefreshCw size={16} />
          </button>
        </div>
      </div>
      {error ? (
        <div className="card">
          <ErrorText error={error} />
          <p>Results are hidden until verification passes. Try refreshing the live data.</p>
          {examples.includes(cid) && !saved && <button onClick={() => setSaved(true)}>Check saved #{cid} instead</button>}
        </div>
      ) : !result ? (
        <div className="bench-loading" role="status">
          <RefreshCw className="rotate" /> Checking the contract, signed answers and transaction proofs…
        </div>
      ) : (
        <Report data={result} />
      )}
    </div>
  );
}
function Report({ data }: { data: Result }) {
  const { report: r, e, records, pack, file } = data;
  const { tally: t, campaign: cid, declaration: d } = r;
  const name = "humanloop-campaign-" + cid;
  const [split, setSplit] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);
  const [quiz, setQuiz] = useState("");
  const [reveal, setReveal] = useState(false);
  const [check, setCheck] = useState("");
  const [zipCheck, setZipCheck] = useState("");
  const items = t.items.filter((i) => !split || Object.values(i.votes).filter(Boolean).length > 1);
  const names = (id: string) => {
    const s = d?.systems.find((x) => x.id === id);
    return s ? s.name + " · " + s.version : label(id);
  };
  const duration = r.duration_seconds;
  const c = e.chain.campaign as OnChain["campaign"] & {
    requester: string;
    operator: string;
    arbiter: string;
    title: string;
  };
  const dispute = e.chain.rounds
    .flatMap((x) => x.batches)
    .find((b) => b.challenge?.outcome === "upheld" && b.status === "rejected");
  const recommendation = guidance(r);
  const key = r.quality;
  const meta = [
    [Users, r.preference_dids, "Voting ME IDs", "Simulated testnet identities"],
    [
      ListChecks,
      key.attempted ? key.correct + " / " + key.attempted : "—",
      "Quality checks correct",
      "All published attempts",
    ],
    [
      Coins,
      r.cost_per_label_umec ? formatMec(r.cost_per_label_umec) : "—",
      "Cost per paid vote",
      "Includes checks and fees, excludes gas",
    ],
    [
      Clock3,
      duration == null ? "—" : Math.floor(duration / 3600) + "h " + (Math.floor(duration / 60) % 60) + "m",
      "Time to close",
      "From funding to certification",
    ],
  ] as const;
  const run = (which: string) => {
    try {
      if (which === "Change a vote") {
        const change = changeVote(e.bundle, e.chain, t.systems[0]?.id);
        if (change.report.problems.some((p) => p.includes("bad answer signature"))) {
          setQuiz(
            "Invalid signature. The altered choice on task " + short(change.task, 6) + " cannot enter the verified export.",
          );
          return;
        }
      } else if (which === "Delete a row") {
        const cut = file.jsonl.split("\n").slice(1).join("\n");
        if (!matchesExport(file, cut)) {
          setQuiz(
            "Missing vote. The edited file contains " +
              (file.count - 1) +
              " of " +
              file.count +
              " paid rows. It fails the export check.",
          );
          return;
        }
      } else if (!verifyBundle({ ...e.bundle, gold: null }, e.chain).ok) {
        setQuiz("Missing quality key. The certificate records a reveal, so this copy fails verification.");
        return;
      }
      setQuiz("This test did not detect a change.");
    } catch (err) {
      setQuiz(String(err));
    }
  };
  return (
    <>
      <div className="bench-status">
        <span>
          <ShieldCheck size={17} />
          {data.offline ? "Saved · 14 Dec 2026" : "Verified live"}
        </span>
        {c.title}
      </div>
      <section className="bench-panel results">
        <div className="vote-chart">
          <div className="bench-overline">
            {t.rows} paid votes · {t.items.length} of {r.prompts} prompts rated
          </div>
          <h2>
            {d
              ? r.rule_result.replace(/^model-[ab]/, (id) => label(id))
              : cid === 7
                ? "A narrow lead for Model A"
                : t.systems.length
                  ? "Preference by response"
                  : "Individual responses"}
          </h2>
          {t.systems.length === 0 && (
            <p>
              Each response ID needs votes on at least two prompts for an aggregate rate. Inspect individual choices below.
            </p>
          )}
          {t.systems.map((s, i) => (
            <div className={"score hue" + i} key={s.id}>
              <div>
                <b>
                  {d ? label(s.id) + " · " : ""}
                  {names(s.id)}
                </b>
                <span>
                  {s.wins} / {s.shown} votes
                </span>
                <strong>{percent(s.win_rate)}</strong>
              </div>
              <div className="meter">
                <div style={{ width: percent(s.win_rate) }} />
              </div>
              <small>
                95% interval · {percent(s.ci95[0])} – {percent(s.ci95[1])}
              </small>
            </div>
          ))}
          <div className="chart-note">
            {cid === 7
              ? "Scripted demonstration. Three of four prompts split the vote. This sample cannot establish a better model."
              : d
                ? "The decision rule uses item-level bootstrap intervals."
                : "These IDs describe answer choices. No model attribution has been verified."}
          </div>
        </div>
        <aside className="pack-pane">
          <div className="pack-icon">
            <FileArchive size={26} />
          </div>
          <h2>Portable proof pack</h2>
          <p>
            {records.length
              ? records.length + " transaction proofs, signed answers, certificate and verified training data."
              : "Signed answers, certificate and training data. No pinned transaction proofs yet. Verify with --live."}
          </p>
          <button onClick={() => save(name + ".zip", pack, "application/zip")}>
            <Download size={17} />
            Download proof pack
          </button>
          <a href={"#/cert/" + cid}>
            Inspect certificate <ArrowUpRight size={16} />
          </a>
        </aside>
      </section>
      <section className="bench-panel decision-panel">
        <div className="eyebrow">{d ? "Registered decision rule" : "Retrospective review · No pre-vote rule"}</div>
        <h2>{d ? r.rule_result.replace(/^model-[ab]/, (id) => label(id)) : "More evidence needed"}</h2>
        <p>
          {recommendation.lacking > 0
            ? "At least " +
              recommendation.shortfall +
              " additional paid votes across " +
              recommendation.lacking +
              " prompts would be needed to reach three per prompt in a follow-up evaluation. "
            : "Every prompt has at least three paid votes. "}
          {recommendation.uncertain
            ? t.systems.length
              ? "The lower end of the leading interval is at or below 50%. A majority is uncertain."
              : "There is no repeated response ID to estimate an overall preference."
            : "The leading response exceeds 50% across the estimated interval."}
          {!d && " This closed example cannot authorize a model release."}
        </p>
        {recommendation.split.length > 0 && (
          <button
            className="ghost"
            onClick={() => {
              setSplit(true);
              setChosen(recommendation.split[0].task_id);
              requestAnimationFrame(() => document.querySelector(".prompts")?.scrollIntoView({ block: "center" }));
            }}
          >
            Review {recommendation.split.length} split {recommendation.split.length===1?"prompt":"prompts"} <ArrowRight />
          </button>
        )}
        {cid===7 && <p><a href="#/quality">Inspect the quality review and derived subset ↗</a></p>}
      </section>
      <section className="bench-metrics">
        {meta.map(([Icon, value, title, hint]) => (
          <div key={title}>
            <div>
              <Icon size={17} />
              {title}
            </div>
            <strong>{value}</strong>
            <small>{hint}</small>
          </div>
        ))}
      </section>
      <div className="bench-head">
        <h2>Explore the votes</h2>
        <div className="filters">
          <button aria-pressed={!split} onClick={() => setSplit(false)}>
            All prompts
          </button>
          <button aria-pressed={split} onClick={() => setSplit(true)}>
            Split votes
          </button>
        </div>
      </div>
      <section className="bench-panel prompts">
        {!items.length && <p>No {split ? "split " : ""}votes in this dataset.</p>}
        {items.map((i, n) => {
          const open = i.task_id === chosen;
          const item = e.bundle.items.find((x) => x.task_id === i.task_id)!.item as {
            responses: { id: string; text: string }[];
          };
          return (
            <div key={i.task_id}>
              <button className="question" aria-expanded={open} onClick={() => setChosen(open ? null : i.task_id)}>
                <span>{String(n + 1).padStart(2, "0")}</span>
                <b>{i.prompt}</b>
                <small>{Object.values(i.votes).join(" – ")}</small>
                <ChevronDown size={18} />
              </button>
              {open && (
                <div className="answers">
                  <div>
                    {item.responses.map((v) => (
                      <article key={v.id}>
                        <b>
                          {names(v.id)} · {i.votes[v.id]} of {i.total}
                        </b>
                        <p>{v.text}</p>
                      </article>
                    ))}
                  </div>
                  <details>
                    <summary>Signed votes and task ID</summary>
                    <code>{i.task_id}</code>
                    {e.bundle.batches.flatMap((b) =>
                      e.chain.rounds.find((x) => x.round === b.round)?.batches[b.index].status === "accepted"
                        ? b.rows
                            .filter((row) => row.accepted && row.task_id === i.task_id)
                            .map((row) => (
                              <p key={row.sig}>
                                Seat {b.enrollment_id} · {names((row.answer as { chosen_id: string }).chosen_id)} · Round{" "}
                                {b.round}
                                <br />
                                <code>{row.sig}</code>
                              </p>
                            ))
                        : [],
                    )}
                  </details>
                </div>
              )}
            </div>
          );
        })}
      </section>
      <section className="bench-grid">
        <div className="bench-panel">
          <h2>Review quality</h2>
          <dl>
            {[
              ["Unanimous prompts", r.repeated ? r.unanimous + " / " + r.repeated + " repeated" : "No repeated prompts"],
              ["First position chosen", t.first_shown_rate == null ? "—" : percent(t.first_shown_rate)],
              ["Rejected rows", r.rejected],
              ["Paid to reviewers", formatMec(r.paid_umec)],
              ["Protocol fees", formatMec(r.fees_umec)],
            ].map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
          <small>
            Intervals resample prompts 2,000 times. They do not measure reviewer independence. Costs use testnet MEC.
          </small>
        </div>
        <div className="bench-panel">
          <h2>Model provenance</h2>
          {d ? (
            <>
              <b>
                <CheckCircle2 size={16} /> Pre-vote declaration matched
              </b>
              <p>{d.criteria}</p>
              <p>
                At least {d.rule.votes_per_item} votes per prompt, {d.rule.min_win_percent}% preference and a lower interval
                above 50%.
              </p>
              {d.systems.map((s) => (
                <details key={s.id}>
                  <summary>
                    {label(s.id)} · {names(s.id)}
                  </summary>
                  {s.settings}
                  <p>System prompt SHA-256</p>
                  <code>{s.prompt_sha256}</code>
                </details>
              ))}
              <p>Declared for {d.date}. Provider generation is unverified.</p>
            </>
          ) : (
            <p>
              {r.commitment
                ? "Model mapping committed. Waiting for the requester to reveal it."
                : "This campaign has no registered model mapping. Only the signed choices and response texts can be verified."}
            </p>
          )}
          {r.commitment && <code>{r.commitment}</code>}
          <h3>Requester decision</h3>
          <p>{data.decision || "No decision published."}</p>
          {data.decision && <small>Requester statement recorded after closure. Outside the pre-vote commitment.</small>}
          <a href="https://github.com/JahanzaibMohsin9/humanloop/tree/main/demo/pilot" target="_blank" rel="noreferrer">
            Prepare a blinded pilot ↗
          </a>
        </div>
      </section>
      <section className="bench-panel lab">
        <div className="eyebrow">Interactive check</div>
        <h2>Try changing the evidence</h2>
        <p>Each test edits a local copy. The signed dataset stays intact.</p>
        <div className="row wrap gap">
          {["Change a vote", "Delete a row", "Hide the quality key"].map((x) => (
            <button
              className="ghost"
              key={x}
              disabled={x === "Hide the quality key" ? !e.chain.certificate?.gold_revealed : !file.count}
              onClick={() => run(x)}
            >
              {x}
            </button>
          ))}
          {!dispute && (
            <a href="#/benchmark/8">
              Replay a dispute <ArrowRight size={15} />
            </a>
          )}
        </div>
        {quiz && (
          <div className="lab-result" role="status">
            {quiz}{" "}
            <button className="link" onClick={() => setQuiz("")}>
              Reset
            </button>
          </div>
        )}
        {dispute && (
          <div className="dispute">
            <h3>Recorded dispute · Seat {dispute.enrollment_id}</h3>
            <p>
              {dispute.challenge?.rows.length} challenged rows in a batch of {dispute.submitted_count}. The proposed payment
              was {formatMec(dispute.value)}.
            </p>
            <button className="ghost" onClick={() => setReveal(!reveal)}>
              {reveal ? "Replay dispute" : "Reveal ruling"}
            </button>
            {reveal && (
              <div className="lab-result" role="status">
                <b>Challenge upheld.</b> The whole batch was rejected. Zero MEC paid for this batch, zero rows in the export.{" "}
                {file.count} paid preference{file.count === 1 ? " remains" : "s remain"} from other batches.
              </div>
            )}
          </div>
        )}
      </section>
      <section className="bench-panel lab">
        <h2>From ME ID to payout</h2>
        <ol className="pathway">
          {[
            "Wallet",
            "Native DID",
            "Level " + c.min_kyc_level + " minimum",
            "One seat per ID",
            "Session signature",
            "MEC settlement",
          ].map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ol>
        <p>
          {new Set([c.requester, c.operator, c.arbiter]).size === 3
            ? "Three different role addresses."
            : "Some requester, operator and arbiter roles share an address."}{" "}
          Testnet identities are simulated.
        </p>
        {records.map((r) => (
          <a
            className="tx-line"
            key={r.hash}
            href={PINNED.lcd + "/cosmos/tx/v1beta1/txs/" + r.hash}
            target="_blank"
            rel="noreferrer"
          >
            <b>{r.title}</b>
            <span>
              {r.code ? "Refused" : "Confirmed"} · Block {r.height} ↗
            </span>
          </a>
        ))}
        <small>
          Selected transaction bytes and result codes checked against repository checkpoints. Event labels are descriptive.
        </small>
      </section>
      <section className="bench-panel lab">
        <h2>Verify the files yourself</h2>
        <p>
          Run this from a trusted HumanLoop checkout after npm ci. The ZIP contains instructions and all supporting files.
        </p>
        <pre>
          npm run verify -- --file {name}.zip{records.length ? "" : " --live"}
        </pre>
        <div className="row gap wrap">
          <button className="ghost" onClick={() => save(name + ".jsonl", file.jsonl, "application/x-ndjson")}>
            Training JSONL
          </button>
          <button
            className="ghost"
            onClick={() => save(name + "-report.json", JSON.stringify(r, null, 2), "application/json")}
          >
            Evaluation report
          </button>
          <label className="button ghost">
            Check your JSONL
            <input
              type="file"
              hidden
              accept=".jsonl"
              onChange={async (ev) => {
                const f = ev.target.files?.[0];
                ev.target.value = "";
                if (!f) return;
                try {
                  const buf = new Uint8Array(await f.arrayBuffer()),
                    expected = new TextEncoder().encode(file.jsonl);
                  setCheck(
                    buf.length === expected.length && buf.every((x, i) => x === expected[i])
                      ? "Exact match to the verified export."
                      : "File differs from the verified export.",
                  );
                } catch {
                  setCheck("Could not read this file.");
                }
              }}
            />
          </label>
        </div>
        <p role="status">{check}</p>
        <label className="button ghost">
          Check a proof pack
          <input
            type="file"
            hidden
            accept=".zip"
            onChange={async (ev) => {
              const f = ev.target.files?.[0];
              ev.target.value = "";
              if (!f) return;
              setZipCheck("Checking archive…");
              try {
                if (f.size > 32 * 1024 * 1024) throw Error("File exceeds 32 MiB.");
                const verified = await checkPack(
                  new Uint8Array(await f.arrayBuffer()),
                  PINNED,
                  records.length
                    ? undefined
                    : async (id) => {
                        if (id !== cid) throw Error("Wrong campaign");
                        return e.chain;
                      },
                );
                if (verified.cid !== cid || verified.digest !== file.digest)
                  throw Error("Different campaign or training data.");
                setZipCheck("Proof pack verified for campaign #" + cid + " · " + verified.labels + " paid votes.");
              } catch (err) {
                setZipCheck("Verification failed. " + (err as Error).message);
              }
            }}
          />
        </label>
        <p role="status">{zipCheck}</p>
        <small>Training SHA-256</small> <code>{file.digest}</code>
      </section>
    </>
  );
}
