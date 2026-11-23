import { useEffect, useState } from "react";
import { AuditBundle, OnChain, VerifyReport, verifyBundle } from "@humanloop/proofs";
import { Info, get, info } from "../api";
import { ErrorText, Notice } from "../App";

type OnChainView = OnChain & {
  campaign: OnChain["campaign"] & { title: string; status: string; requester: string; stats: Record<string, number>; license_id?: string };
  certificate: (NonNullable<OnChain["certificate"]> & { rejection_rate_bps: number; license_id: string; assignee: string; terms_hash: string; closed_at: number; force_closed: boolean; stats_hash?: string | null; gold_uri?: string | null; min_kyc_level: number }) | null;
};

export function Certificate({ cid }: { cid: number }) {
  const [chain, setChain] = useState<OnChainView | null>(null);
  const [inf, setInf] = useState<Info | null>(null);
  const [report, setReport] = useState<VerifyReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [drag, setDrag] = useState(false);

  useEffect(() => {
    Promise.all([get<OnChainView>(`/api/campaigns/${cid}/onchain`), info()]).then(([c, i]) => {
      setChain(c);
      setInf(i);
    }, setError);
  }, [cid]);

  const run = (bundle: AuditBundle) => {
    if (!chain) return;
    setReport(verifyBundle(bundle, chain));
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
  const fromFile = async (file: File) => {
    setError(null);
    try {
      run(JSON.parse(await file.text()));
    } catch (e) {
      setError(new Error(`Could not read that file as an audit bundle: ${(e as Error).message}`));
    }
  };

  if (error && !chain) return <ErrorText error={error} />;
  if (!chain || !inf) return <p className="muted">Reading the chain…</p>;
  const cert = chain.certificate;
  const c = chain.campaign;

  return (
    <>
      <p className="muted small">Dataset Provenance Certificate · campaign #{cid}</p>
      <h1>{c.title}</h1>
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
        <Stat label="Unique humans (ME IDs)" value={cert ? cert.n_unique_humans : c.stats.n_unique_humans ?? 0} />
        <Stat label="Max labels per human" value={cert ? cert.max_labels_per_human : c.stats.max_labels_per_human ?? 0} />
        <Stat label="Rejection rate" value={cert ? `${(cert.rejection_rate_bps / 100).toFixed(1)}%` : "–"} />
        <Stat label="ME ID level required" value={`≥ ${cert?.min_kyc_level ?? c.min_kyc_level}`} />
        <Stat label="Gold set revealed" value={cert ? (cert.gold_revealed ? "yes, matches commitment" : "no") : "at close"} />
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
        <dt>Contract (no admin; immutable)</dt>
        <dd className="mono">
          <a href={`${inf.lcd}/cosmwasm/wasm/v1/contract/${inf.contract}`} target="_blank" rel="noreferrer">
            {inf.contract}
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
          Checks, in your browser, that every row was signed by an enrolled ME ID's session key, that rows hash to the batch roots each worker
          confirmed, that those roots chain to the dataset root above, that the counts match, and that the gold set matches its commitment.
        </p>
        <div className="row gap wrap">
          <button onClick={fromCoordinator} disabled={busy || !cert}>
            {busy ? "Verifying…" : "Verify the published audit bundle"}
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
      {report && (
        <div className="card">
          {report.ok ? (
            <Notice kind="ok">
              Verified: {report.labels} labels from {report.humans} verified humans; all {report.checks.length} checks passed.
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

      <h2>What this does and doesn't prove</h2>
      <ul className="caveats">
        <li>"Unique humans" means unique ME IDs; the contract allows one seat per ME ID however many wallets a person has.</li>
        <li>
          <b>On testnet, ME IDs come from ME's self-serve faucet and are simulated (no real identity check).</b> On mainnet the same contract
          query reads real KYC.
        </li>
        <li>Verified humans may still use AI tools. The QA rules (hidden gold questions, a minimum time per task) are published in stats.json.</li>
        <li>Identity rental can't be fully excluded. Each row is attributable to an ME ID and wallet.</li>
        <li>Trusted parts: the arbiter (from the contract's allowlist) and this operator-served website.</li>
      </ul>
    </>
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="card stat">
      <div className="muted small">{label}</div>
      <div className="big">{value}</div>
    </div>
  );
}
