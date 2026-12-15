import { ArrowLeft, Download, ShieldCheck, FileUp, RefreshCw } from "lucide-react";
import records from "../records.json";
import { useEffect, useRef, useState } from "react";
import {
  AuditBundle,
  OnChain,
  PreferenceTally,
  VerifyReport,
  changeVote,
  verifiedExport,
  readOnChain,
  tallyPreferences,
  verifyBundle,
} from "@humanloop/proofs";
import { formatMec } from "../api";
import { ErrorText, Notice } from "../App";
import { PINNED } from "../network";

const LCD_KEY = "hl.lcd";
const savedLcd = () => {
  try {
    return localStorage.getItem(LCD_KEY) || PINNED.lcd;
  } catch {
    return PINNED.lcd;
  }
};

type OnChainView = OnChain & {
  campaign: OnChain["campaign"] & {
    title: string;
    status: string;
    requester: string;
    arbiter: string;
    operator: string;
    ledger: Record<string, string>;
    stats: Record<string, number>;
    license_id?: string;
  };
  certificate:
    | (NonNullable<OnChain["certificate"]> & {
        rejection_rate_bps: number;
        license_id: string;
        assignee: string;
        terms_hash: string;
        closed_at: number;
        force_closed: boolean;
        stats_hash?: string | null;
        gold_uri?: string | null;
        min_kyc_level: number;
      })
    | null;
};

export function Certificate({ cid }: { cid: number }) {
  const [chain, setChain] = useState<OnChainView | null>(null);
  const [lcd, setLcd] = useState(savedLcd);
  const [lcdDraft, setLcdDraft] = useState(lcd);
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(true);
  const [input, setInput] = useState<File | null>(null);
  const [result, setResult] = useState<{
    bundle: AuditBundle;
    report: VerifyReport;
    tally?: PreferenceTally;
    file?: ReturnType<typeof verifiedExport>;
  } | null>(null);
  const [edit, setEdit] = useState<ReturnType<typeof changeVote> | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const reset = () => {
    setBusy(true);
    setError(null);
    setResult(null);
    setEdit(null);
  };
  const load = (file: File | null) => {
    reset();
    setInput(file);
    setRetry((n) => n + 1);
  };
  const useNode = (url: string) => {
    const u = url.trim().replace(/\/$/, "") || PINNED.lcd;
    try {
      localStorage.setItem(LCD_KEY, u);
    } catch {
      /* session only */
    }
    reset();
    setChain(null);
    setLcd(u);
    setRetry((n) => n + 1);
  };
  useEffect(() => {
    let active = true;
    const abort = new AbortController();
    const verify = async () => {
      const c = (await readOnChain({ ...PINNED, lcd }, cid, (url) =>
        fetch(url, { signal: AbortSignal.any([abort.signal, AbortSignal.timeout(15000)]) }),
      )) as OnChainView;
      if (!active) return;
      if (c.campaign.id !== cid) throw new Error("Wrong campaign returned by the node.");
      setChain(c);
      if (!c.certificate) return;
      const readPublished = async () => {
        const r = await fetch("/api/campaigns/" + cid + "/audit.json", {
          signal: AbortSignal.any([abort.signal, AbortSignal.timeout(20000)]),
        });
        if (!r.ok) throw new Error("Audit file unavailable (" + r.status + "). Reload or check a saved file.");
        return r.json();
      };
      const bundle: AuditBundle = input ? JSON.parse(await input.text()) : await readPublished();
      if (!active) return;
      const report = verifyBundle(bundle, c);
      if (!report.ok) {
        setResult({ bundle, report });
        return;
      }
      const file = bundle.gold ? verifiedExport(bundle, c) : undefined;
      setResult({ bundle, report, file, tally: file ? tallyPreferences(bundle, c) : undefined });
    };
    verify()
      .catch((e) => {
        if (active) setError(e);
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
      abort.abort();
    };
  }, [cid, lcd, retry, input]);
  const nodePicker = (
    <form
      className="row gap wrap small nodepick"
      onSubmit={(e) => {
        e.preventDefault();
        useNode(lcdDraft);
      }}
    >
      <label className="muted" htmlFor="lcd">
        Chain data read directly from Meta Earth node
      </label>
      <input id="lcd" className="mono grow" value={lcdDraft} onChange={(e) => setLcdDraft(e.target.value)} spellCheck={false} />
      <button className="ghost" type="submit">
        Use this node
      </button>
      {lcd !== PINNED.lcd && (
        <button className="ghost" type="button" onClick={() => (setLcdDraft(PINNED.lcd), useNode(PINNED.lcd))}>
          Reset
        </button>
      )}
    </form>
  );

  const cert = chain?.certificate;
  const c = chain?.campaign;
  const report = edit?.report ?? result?.report;
  const tally = edit?.tally ?? result?.tally;
  const file = result?.file;
  const filename = "humanloop-campaign-" + cid + ".jsonl";
  const save = (name: string, content: string, type: string) => {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  };
  const download = () => {
    if (!file || !report?.ok || busy || edit) return;
    save(filename, file.jsonl, "application/x-ndjson");
  };
  const timeline = records.filter((r) => r.cid === cid);
  return (
    <>
      <a className="backlink" href="#/campaigns">
        <ArrowLeft size={16} /> Campaigns
      </a>
      <p className="eyebrow">Meta Earth testnet · Campaign #{cid}</p>
      <h1>{c?.title ?? "Dataset certificate"}</h1>
      <section
        className="card audit"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          if (e.dataTransfer.files[0]) load(e.dataTransfer.files[0]);
        }}
      >
        <div aria-live="polite">
          {busy && (
            <p>
              <RefreshCw className="rotate" size={17} /> {chain ? "Checking signed rows…" : "Reading the Meta Earth contract…"}
            </p>
          )}
          <ErrorText error={error} />
          {c && !cert && !busy && <p>This campaign is {c.status}. A certificate is available after closure.</p>}
          {edit && (
            <Notice kind="warn">
              Local simulation · {edit.before} → {edit.after}. The signed original is unchanged.
            </Notice>
          )}
          {report &&
            (report.ok ? (
              <>
                <div className="passed">
                  <ShieldCheck />
                  {report.checks.length} checks passed · {input ? "Local file" : "Published bundle"}
                </div>
                <p className="summary">
                  {report.labels} paid labels · {report.humans} credited ME IDs
                </p>
              </>
            ) : (
              <Notice kind="bad">
                <b>{edit ? "Vote change detected" : "Verification failed"}</b> · Download blocked.
                <br />
                {report.problems[0]}
              </Notice>
            ))}
          {cert && !cert.gold_revealed && (
            <Notice kind="warn">Forced close. No on-chain quality key reveal.{!file && " Training export unavailable."}</Notice>
          )}
        </div>
        {cert && (
          <div className="row gap wrap">
            <button disabled={busy || !!edit || !report?.ok || !file?.count} onClick={download}>
              <Download /> Download verified JSONL
            </button>
            {report?.ok && !input && <a className="button ghost" href={"#/benchmark/"+cid}>Benchmark &amp; proof pack ↗</a>}
            {edit ? (
              <button className="ghost" onClick={() => setEdit(null)}>
                Restore original
              </button>
            ) : (
              <button
                className="ghost"
                disabled={!result || !report?.ok || !file?.count}
                onClick={() => {
                  if (result && chain) setEdit(changeVote(result.bundle, chain, result.tally?.systems[0]?.id));
                }}
              >
                Change one vote
              </button>
            )}
            {file && report?.ok && !edit && tally && (
              <button
                className="ghost"
                onClick={() => {
                  const repeated = tally.items.filter((i) => i.total >= 2);
                  const summary = {
                    campaign: cid,
                    network: PINNED.chainId,
                    contract: PINNED.contract,
                    node: lcd,
                    dataset_root: cert.dataset_root,
                    verified_jsonl_sha256: file.digest,
                    labels: report.labels,
                    credited_testnet_ids: report.humans,
                    rejected_rows: cert.rows_rejected,
                    paid_umec: c?.ledger.paid_total,
                    prompts_with_multiple_votes: repeated.length,
                    unanimous_prompts: repeated.filter((i) => Object.values(i.votes).includes(i.total)).length,
                    ...tally,
                  };
                  save("humanloop-" + cid + "-report.json", JSON.stringify(summary, null, 2), "application/json");
                }}
              >
                Evaluation report
              </button>
            )}
            <button className="ghost" disabled={busy} onClick={() => picker.current?.click()}>
              <FileUp /> Check file
            </button>
            <input
              hidden
              ref={picker}
              type="file"
              accept=".json,application/json"
              onChange={(e) => {
                if (e.target.files?.[0]) load(e.target.files[0]);
                e.target.value = "";
              }}
            />
          </div>
        )}
        <div className="row gap wrap muted small" style={{ marginTop: 14 }}>
          <span>
            Node · {lcd} {input && " · " + input.name}
          </span>
          <button
            className="link"
            disabled={busy}
            onClick={() => {
              setChain(null);
              load(null);
            }}
          >
            Reload published data
          </button>
        </div>
        {report && (
          <details>
            <summary>Inspect {report.checks.length} checks</summary>
            {!report.ok && (
              <ul>
                {report.problems.map((p, i) => (
                  <li key={i} className="bad-text">
                    {p}
                  </li>
                ))}
              </ul>
            )}
            <ul className="checks">
              {report.checks.map((k, i) => (
                <li key={i} className={k.ok ? "ok" : "bad"}>
                  {k.ok ? "✓" : "✗"} {k.name} {!k.ok && k.detail}
                </li>
              ))}
            </ul>
          </details>
        )}
        <details>
          <summary>Change node or verify a local file</summary>
          {nodePicker}
          <p>Drop an audit JSON file on this panel to verify it locally against the selected node. No file is uploaded.</p>
        </details>
      </section>
      {report && tally && <Results tally={tally} verified={report.ok && !edit} />}
      {file && report?.ok && !edit && (
        <details className="card">
          <summary>Use the verified rows in Python</summary>
          <p>
            Built locally from paid, non-gold choices and committed prompts. The operator’s annotator alias is omitted. Two replies produce
            a preference pair. With more replies, the rejected field is a list.
          </p>
          <pre className="snippet">{`from datasets import load_dataset\nds = load_dataset("json", data_files="${filename}", split="train")`}</pre>
          <p className="mono">SHA-256 · {file.digest}</p>
        </details>
      )}
      {c && chain && (
        <>
          <h2>Settlement</h2>
          <div className="grid stats">
            <Stat label="Paid to workers" value={formatMec(c.ledger.paid_total)} />
            <Stat label="Refunded" value={formatMec(c.ledger.refunded)} />
            <Stat label="Rejected rows" value={c.stats.rows_rejected} />
            <Stat label="Payout rounds" value={chain.rounds.length} />
          </div>
          {timeline.length > 0 && (
            <ol className="card history">
              {timeline.map((r) => (
                <li key={r.hash}>
                  <span>{r.title}</span>
                  <a href={PINNED.lcd + "/cosmos/tx/v1beta1/txs/" + r.hash} target="_blank" rel="noreferrer">
                    Block {r.height} ↗
                  </a>
                </li>
              ))}
            </ol>
          )}
          {c.operator === c.arbiter && <p className="muted small">This test used the same address for the operator and arbiter.</p>}
          <details className="card">
            <summary>Contract record and audit files</summary>
            {cert && <p>Certified {new Date(cert.closed_at * 1000).toUTCString()}</p>}
            <div className="grid stats">
              <Stat label="Labels" value={cert ? cert.n_labels : (c.stats.tasks_credited ?? 0) - (c.stats.gold_credited ?? 0)} />
              <Stat
                label="Credited ME IDs"
                value={cert ? cert.n_unique_humans : (c.stats.n_unique_humans ?? 0)}
                sub="Includes paid quality checks"
              />
              <Stat label="Max labels per ID" value={cert ? cert.max_labels_per_human : (c.stats.max_labels_per_human ?? 0)} />
              <Stat label="Rejection rate" value={cert ? `${(cert.rejection_rate_bps / 100).toFixed(1)}%` : "–"} />
              <Stat label="ME ID level required" value={`≥ ${cert?.min_kyc_level ?? c.min_kyc_level}`} />
              <Stat
                label="Gold set revealed"
                value={cert ? (cert.gold_revealed ? "Yes" : "No") : "At close"}
                sub={cert ? (cert.gold_revealed ? "matches the commitment" : "force-closed") : "committed at creation"}
              />
            </div>
            <dl className="kv card">
              <dt>Dataset root</dt>
              <dd className="mono">{cert?.dataset_root ?? "written at close"}</dd>
              <dt>Item root</dt>
              <dd className="mono">{c.item_root}</dd>
              {cert && (
                <>
                  <dt>License · assignee</dt>
                  <dd>
                    {cert.license_id} · {cert.assignee}
                  </dd>
                  <dt>Worker terms hash</dt>
                  <dd className="mono">{cert.terms_hash}</dd>
                  {cert.stats_hash && (
                    <>
                      <dt>QA stats hash (operator-reported)</dt>
                      <dd className="mono">
                        {cert.stats_hash} · <a href={`/api/campaigns/${cid}/stats.json`}>stats.json</a>
                      </dd>
                    </>
                  )}
                </>
              )}
              {cert && (
                <>
                  <dt>Downloads</dt>
                  <dd>
                    <a href={`/api/campaigns/${cid}/README.md`}>README.md</a> (Hugging Face dataset card) ·{" "}
                    <a href={`/api/campaigns/${cid}/audit.json`}>audit.json</a> · <a href={`/api/campaigns/${cid}/gold.json`}>gold.json</a>
                  </dd>
                </>
              )}
              <dt>Contract (no admin; immutable)</dt>
              <dd className="mono">
                <a href={`${lcd}/cosmwasm/wasm/v1/contract/${PINNED.contract}`} target="_blank" rel="noreferrer">
                  {PINNED.contract}
                </a>
              </dd>
              <dt>Requester</dt>
              <dd className="mono">{c.requester}</dd>
              <dt>Operator</dt>
              <dd className="mono">{c.operator}</dd>
              <dt>Arbiter</dt>
              <dd className="mono">{c.arbiter}</dd>
              <dt>Rounds · batches</dt>
              <dd>
                {chain.rounds.length} · {chain.rounds.reduce((n, r) => n + r.batches.length, 0)}
              </dd>
            </dl>
          </details>
          <p className="muted">
            The contract checks eligibility at enrollment and limits each ME ID to one seat. The operator evaluates quality, and the named
            arbiter rules on challenges. A signature cannot establish who controlled a key or whether they used AI.
          </p>
        </>
      )}
    </>
  );
}

function Stat({ label, value, sub }: { label: string; value: string | number; sub?: string }) {
  return (
    <div className="card stat">
      <div className="muted small">{label}</div>
      <div className="big">{value}</div>
      {sub && <div className="muted small">{sub}</div>}
    </div>
  );
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

/** Preference results recomputed in the browser from the bundle just checked. */
function Results({ tally, verified }: { tally: PreferenceTally; verified: boolean }) {
  const repeated = tally.items.filter((i) => i.total >= 2);
  const unanimous = repeated.filter((i) => Object.values(i.votes).includes(i.total)).length;
  return (
    <>
      <h2>Preference results</h2>
      {!verified && <Notice kind="bad">The bundle failed verification, so these numbers can't be trusted.</Notice>}
      <p className="muted small">
        Your browser counted these from the {tally.rows} paid answers in the bundle (accepted rows of accepted batches; hidden gold
        questions excluded). Nothing here comes from the operator's database.
        {tally.rows < 100 && " Demo scale: with this few answers, the intervals are wide."}
      </p>
      {repeated.length > 0 && (
        <p>
          {unanimous} of {repeated.length} prompts with multiple votes had unanimous agreement.
        </p>
      )}
      {tally.systems.length > 0 && (
        <div className="card">
          <b>Ranking by response id</b>
          <p className="muted small">
            Share of votes won when shown, with a 95% bootstrap interval over items ({tally.bootstrap.resamples} resamples, seed{" "}
            {tally.bootstrap.seed}, so anyone gets the same numbers). This is a model ranking when the requester gave each model the same
            response id in every item.
          </p>
          <table className="tally">
            <thead>
              <tr>
                <th>Response id</th>
                <th>Win rate</th>
                <th>95% interval</th>
                <th>Wins / votes</th>
                <th>Items</th>
              </tr>
            </thead>
            <tbody>
              {tally.systems.map((s) => (
                <tr key={s.id}>
                  <td className="mono">{s.id}</td>
                  <td>
                    <span className="bar">
                      <span className="ci" style={{ left: pct(s.ci95[0]), width: pct(Math.max(s.ci95[1] - s.ci95[0], 0.005)) }} />
                      <span className="pt" style={{ left: pct(s.win_rate) }} />
                    </span>{" "}
                    {pct(s.win_rate)}
                  </td>
                  <td>
                    {pct(s.ci95[0])}–{pct(s.ci95[1])}
                  </td>
                  <td>
                    {s.wins} / {s.shown}
                  </td>
                  <td>{s.items}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="card">
        <b>Votes per item</b>
        <table className="tally">
          <thead>
            <tr>
              <th>Prompt</th>
              <th>Votes</th>
              <th>Preferred</th>
            </tr>
          </thead>
          <tbody>
            {tally.items.map((it) => (
              <tr key={it.task_id}>
                <td title={it.prompt}>{it.prompt.length > 80 ? `${it.prompt.slice(0, 80)}…` : it.prompt}</td>
                <td className="mono small">
                  {Object.entries(it.votes)
                    .map(([id, n]) => `${id}: ${n}`)
                    .join(" · ")}
                </td>
                <td className="mono">{it.winner ?? (it.total ? "tie" : "–")}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {tally.first_shown_rate !== null && (
          <p className="muted small">
            Position check: the response shown first was chosen {pct(tally.first_shown_rate)} of the time. Display order is shuffled per
            task and recorded in each signed answer.
          </p>
        )}
      </div>
    </>
  );
}
