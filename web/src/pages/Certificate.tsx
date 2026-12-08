import { useEffect, useState } from "react";
import { AuditBundle, OnChain, PreferenceTally, VerifyReport, readOnChain, tallyPreferences, verifyBundle } from "@humanloop/proofs";
import { Info, get, info } from "../api";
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
  campaign: OnChain["campaign"] & { title: string; status: string; requester: string; stats: Record<string, number>; license_id?: string };
  certificate: (NonNullable<OnChain["certificate"]> & { rejection_rate_bps: number; license_id: string; assignee: string; terms_hash: string; closed_at: number; force_closed: boolean; stats_hash?: string | null; gold_uri?: string | null; min_kyc_level: number }) | null;
};

export function Certificate({ cid }: { cid: number }) {
  const [chain, setChain] = useState<OnChainView | null>(null);
  const [inf, setInf] = useState<Info | null>(null);
  const [report, setReport] = useState<VerifyReport | null>(null);
  const [tally, setTally] = useState<PreferenceTally | null>(null);
  const [tamperNote, setTamperNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [drag, setDrag] = useState(false);
  const [retrySeq, setRetrySeq] = useState(0);
  // The chain is read straight from a Meta Earth node, never through the HumanLoop server.
  const [lcd, setLcd] = useState(savedLcd);
  const [lcdDraft, setLcdDraft] = useState(lcd);

  useEffect(() => {
    setChain(null);
    setReport(null);
    setTally(null);
    setTamperNote(null);
    setError(null);
    Promise.all([readOnChain({ lcd, contract: PINNED.contract, chainId: PINNED.chainId }, cid) as Promise<OnChainView>, info()]).then(([c, i]) => {
      setChain(c);
      setInf(i);
    }, setError);
  }, [cid, lcd, retrySeq]);
  const useNode = (url: string) => {
    const u = url.trim().replace(/\/$/, "") || PINNED.lcd;
    try {
      localStorage.setItem(LCD_KEY, u);
    } catch {
      /* per-viewer convenience only */
    }
    setLcd(u);
  };

  const run = (bundle: AuditBundle, note: string | null = null) => {
    if (!chain) return;
    setTamperNote(note);
    setReport(verifyBundle(bundle, chain));
    try {
      setTally(tallyPreferences(bundle, chain));
    } catch {
      setTally(null);
    }
  };
  const fromCoordinator = async () => {
    setBusy(true);
    setError(null);
    try {
      run(await get<AuditBundle>(`/api/campaigns/${cid}/audit.json`));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const simulateTamper = async () => {
    setBusy(true);
    setError(null);
    try {
      const bundle = await get<AuditBundle>(`/api/campaigns/${cid}/audit.json`);
      const forged = structuredClone(bundle);
      const row = forged.batches.flatMap((b) => b.rows).find((r) => !r.gold) ?? forged.batches.flatMap((b) => b.rows)[0];
      const ans = row?.answer as { chosen_id?: string; displayed_order?: string[] } | undefined;
      const alt = ans?.displayed_order?.find((id) => id !== ans.chosen_id);
      if (!row || !ans || !alt) throw new Error("No answer row available to tamper with.");
      const prev = ans.chosen_id;
      ans.chosen_id = alt;
      run(forged, `Simulated tamper in memory: changed task ${row.task_id.slice(0, 12)}… from "${prev}" to "${alt}".`);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const fromFile = async (file: File) => {
    setError(null);
    try {
      run(JSON.parse(await file.text()));
    } catch (e) {
      setError(new Error(`Could not read that file as an audit bundle: ${(e as Error).message}`));
    }
  };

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
  if (error && !chain)
    return (
      <>
        <ErrorText error={error} />
        <div className="row gap wrap" style={{ marginBottom: 12 }}>
          <button onClick={() => setRetrySeq((n) => n + 1)}>Retry chain read</button>
        </div>
        {nodePicker}
      </>
    );
  if (!chain || !inf) return <p className="muted">Reading the chain from {lcd}…</p>;
  const contractMismatch = inf.contract !== PINNED.contract;
  const cert = chain.certificate;
  const c = chain.campaign;

  return (
    <>
      <p className="muted small">Dataset Provenance Certificate · campaign #{cid}</p>
      <h1>{c.title}</h1>
      {contractMismatch && (
        <Notice kind="bad">
          This server says its contract is {inf.contract}, but this page was built for {PINNED.contract}. The numbers below are read from the
          pinned contract.
        </Notice>
      )}
      {cert ? (
        <Notice kind="ok">
          Closed and certified on {new Date(cert.closed_at * 1000).toUTCString()}
          {cert.force_closed ? " (force-closed after the grace period; gold set not revealed)." : "."}
        </Notice>
      ) : (
        <Notice>This campaign is still {c.status}. The certificate is written by the contract when it closes; live numbers are shown below.</Notice>
      )}

      <h2>Computed by the contract</h2>
      <div className="grid stats">
        <Stat label="Labels" value={cert ? cert.n_labels : (c.stats.tasks_credited ?? 0) - (c.stats.gold_credited ?? 0)} />
        <Stat label="Unique humans" value={cert ? cert.n_unique_humans : c.stats.n_unique_humans ?? 0} sub="distinct ME IDs" />
        <Stat label="Max per human" value={cert ? cert.max_labels_per_human : c.stats.max_labels_per_human ?? 0} />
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
              <a href={`/api/campaigns/${cid}/export.jsonl`}>export.jsonl</a> (DPO format) ·{" "}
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
        <dt>Rounds · batches</dt>
        <dd>
          {chain.rounds.length} · {chain.rounds.reduce((n, r) => n + r.batches.length, 0)}
        </dd>
      </dl>

      <h2>Verify the data yourself</h2>
      {nodePicker}
      <div
        className={`card drop ${drag ? "over" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          const f = e.dataTransfer.files[0];
          if (f) fromFile(f);
        }}
      >
        <p>
          Checks, in your browser, against the chain data read above (not supplied by this server), that every row was signed by an enrolled ME ID's session key, that rows hash to the batch roots each worker
          confirmed, that those roots chain to the dataset root above, that the counts match, and that the gold set matches its commitment.
        </p>
        <div className="row gap wrap">
          <button onClick={fromCoordinator} disabled={busy || !cert}>
            {busy ? "Verifying…" : "Verify the published audit bundle"}
          </button>
          <button className="ghost" onClick={simulateTamper} disabled={busy || !cert} title="Flips 1 answer in memory to test tamper detection">
            Simulate tamper (edit 1 answer)
          </button>
          <label className="button ghost">
            Or choose a bundle file
            <input type="file" accept="application/json,.json" hidden onChange={(e) => e.target.files?.[0] && fromFile(e.target.files[0])} />
          </label>
        </div>
        {!cert && <p className="muted small">The audit bundle is published when the campaign closes.</p>}
        <p className="muted small">You can also drop a bundle file here.</p>
      </div>
      <ErrorText error={error} />
      {tamperNote && <Notice kind="warn">{tamperNote}</Notice>}
      {report && (
        <div className="card">
          {report.ok ? (
            <Notice kind="ok">
              Verified: {report.labels} label{report.labels === 1 ? "" : "s"} from {report.humans} verified human{report.humans === 1 ? "" : "s"}; all {report.checks.length} checks passed.
            </Notice>
          ) : (
            <Notice kind="bad">
              {report.problems.length} problem{report.problems.length === 1 ? "" : "s"} found.
            </Notice>
          )}
          <ul className="checks">
            {report.checks.map((k, i) => (
              <li key={i} className={k.ok ? "ok" : "bad"}>
                {k.ok ? "✓" : "✗"} {k.name}
                {!k.ok && k.detail ? <span className="muted"> · {k.detail}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      )}

      {report && tally && <Results tally={tally} verified={report.ok} />}

      {cert && (
        <>
          <h2>Use in your AI pipeline</h2>
          <div className="card">
            <p className="muted small">
              Load the verified DPO preference pairs directly in Python (<code>datasets</code> / <code>trl</code>), or verify independently from the
              command line against any Meta Earth node:
            </p>
            <pre className="snippet">{`# Python (Hugging Face datasets / DPO)\nfrom datasets import load_dataset\nds = load_dataset("json", data_files="${location.origin}/api/campaigns/${cid}/export.jsonl", split="train")\n\n# Independent CLI verifier (reads chain directly from ${lcd})\nnpx tsx coordinator/scripts/verify-live.ts ${cid} ${location.origin} --tamper`}</pre>
          </div>
        </>
      )}

      <h2>What this does and doesn't prove</h2>
      <ul className="caveats">
        <li>"Unique humans" means unique ME IDs; the contract allows one seat per ME ID however many wallets a person has.</li>
        <li>
          <b>On testnet, ME IDs come from ME's self-serve faucet and are simulated (no real identity check).</b> On mainnet the same contract
          query reads real KYC.
        </li>
        <li>Verified humans may still use AI tools. The QA rules (hidden gold questions, a minimum time per task) are published in stats.json.</li>
        <li>Identity rental can't be fully excluded. Each row is attributable to an ME ID and wallet.</li>
        <li>
          Trusted parts: the arbiter (from the contract's allowlist) and the code of this page. The chain data comes from the Meta Earth node
          shown above, which you can change; the audit bundle is checked against it, so the HumanLoop server can't fake a passing result.
        </li>
      </ul>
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

const pct = (x: number) => `${(x * 100).toFixed(0)}%`;

/** Preference results recomputed in the browser from the bundle just checked. */
function Results({ tally, verified }: { tally: PreferenceTally; verified: boolean }) {
  return (
    <>
      <h2>Results, recomputed from the rows</h2>
      {!verified && <Notice kind="bad">The bundle failed verification, so these numbers can't be trusted.</Notice>}
      <p className="muted small">
        Your browser counted these from the {tally.rows} paid answers in the bundle (accepted rows of accepted batches; hidden gold questions
        excluded). Nothing here comes from the operator's database.
        {tally.rows < 100 && " Demo scale: with this few answers, the intervals are wide."}
      </p>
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
            Position check: the response shown first was chosen {pct(tally.first_shown_rate)} of the time. Display order is shuffled per task
            and recorded in each signed answer.
          </p>
        )}
      </div>
    </>
  );
}
