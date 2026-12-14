import { useCallback, useEffect, useState } from "react";
import { Campaign, formatMec, get, post, info, waitForTx } from "../api";
import { ConnectPrompt, ErrorText, Notice, useWallet } from "../App";
import { downloadJson, readBackup, requesterBackup, requesterToken, saveRequesterToken } from "../session";
import { validateDeclaration,commitment,marker } from "@humanloop/proofs";
import { execute } from "../wallet";

interface ChallengeInfo {
  rows: number[];
  reason: string;
  bond?: string;
  challenged_at?: number;
  outcome?: string | null;
}

interface ReviewBatch {
  round: number;
  index: number;
  enrollment_id: number;
  batch_seq: number;
  status: string;
  submitted: number;
  accepted: number;
  challenge?: ChallengeInfo | null;
  signals: { gold_hit_rate: number | null; median_ms: number | null; agreement: number | null };
  rows: { row: number; task_id: string; prompt: string; chosen: string; accepted: boolean; reason: string | null; gold: boolean; elapsed_ms: number }[];
}

const pct = (x: number | null) => (x == null ? "–" : `${Math.round(x * 100)}%`);

export function Manage({ cid }: { cid: number }) {
  const w = useWallet();
  const [token, setToken] = useState(() => requesterToken(cid));
  const [contract, setContract] = useState<string | null>(null);
  const [c, setC] = useState<Campaign | null>(null);
  const [review, setReview] = useState<ReviewBatch[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [reveal, setReveal] = useState<File | null>(null);
  const [decision, setDecision] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);

  const load = useCallback(async () => {
    const camp = await get<Campaign>(`/api/campaigns/${cid}`);
    setC(camp);
    if (token) setReview(await get<ReviewBatch[]>(`/api/campaigns/${cid}/review`, { "x-hl-requester": token }));
    else setReview(await get<ReviewBatch[]>(`/api/campaigns/${cid}/disputes`));
  }, [cid, token]);
  useEffect(() => {
    info().then((i) => setContract(i.contract), () => undefined);
  }, []);
  useEffect(() => {
    load().catch(setError);
    const t = setInterval(() => load().catch(() => undefined), 20_000);
    return () => clearInterval(t);
  }, [load]);

  if (!c) return error ? <ErrorText error={error} /> : <p className="muted">Loading…</p>;
  if (!w.address) return <ConnectPrompt why="Connect the requester or arbiter wallet for this campaign." />;
  const isRequester = w.address === c.requester;
  const isArbiter = !!c.arbiter && w.address === c.arbiter;

  const send = async (label: string, msg: unknown, funds?: { denom: string; amount: string }[]) => {
    setError(null);
    setNote(null);
    try {
      const i = await info();
      setBusy("Approve the transaction in your wallet…");
      const hash = await execute(w.address!, i.contract, msg, { funds, memo: `HumanLoop: ${label}` });
      setBusy("Waiting for the transaction…");
      const tx = await waitForTx(hash);
      if (tx.code !== 0) throw new Error(`The contract refused: ${tx.raw_log ?? tx.code}`);
      setNote(`${label}: done (tx ${hash.slice(0, 10)}…).`);
      await load();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  };

  const restore = async (file: File) => {
    setError(null);
    try {
      const b = await readBackup(file, { contract: contract!, cid, format: "humanloop/requester-key/v1" });
      // The coordinator only answers the review with the right key: use that as the check.
      await get(`/api/campaigns/${cid}/review`, { "x-hl-requester": b.requester_token! });
      saveRequesterToken(cid, b.requester_token!);
      setToken(b.requester_token!);
      setNote("Requester key restored in this browser.");
    } catch (e) {
      setError((e as { status?: number }).status === 403 ? new Error("The coordinator didn't accept that key for this campaign.") : e);
    }
  };

  const close = async () => {
    const msg = await get<unknown>(`/api/campaigns/${cid}/close-msg`, { "x-hl-requester": token! });
    await send("close campaign", msg);
  };

  const l = c.ledger;
  // The contract's close rule: everything settled, and either past deadline + proposal grace or no escrow left.
  const closesAt = c.deadline + c.proposal_grace;
  const forceCloseAt = c.grace != null ? c.deadline + c.grace : null;
  const nowSec = Date.now() / 1000;
  const unsettled = BigInt(l.escrow_pending ?? "0") > 0n || BigInt(l.escrow_disputed ?? "0") > 0n;
  const early = nowSec <= closesAt && BigInt(l.escrow_available ?? "0") > 0n;
  const closeBlock = unsettled
    ? "Some batches are still in review or disputed. Closing opens once every batch is settled."
    : early
      ? `Closing opens on ${new Date(closesAt * 1000).toLocaleString()} (deadline plus the proposal grace), or earlier once every task is paid.`
      : null;
  const canForceClose = c.status === "open" && forceCloseAt != null && nowSec > forceCloseAt && !unsettled;
  return (
    <>
      <p className="muted small">
        Campaign #{cid} · <a href={`#/c/${cid}`}>worker view</a> · <a href={`#/cert/${cid}`}>on-chain record</a>
        {c.arbiter && (
          <>
            {" "}
            · arbiter <span className="mono">{c.arbiter}</span>
          </>
        )}
      </p>
      <h1>{c.title}</h1>
      {isRequester && token && c.status === "closed" && c.terms_text?.includes(marker) && (
        <details className="card">
          <summary>Publish a committed model comparison</summary>
          <p>
            For pilot campaigns only. Choose reveal.json after closure. This permanently publishes both configurations,
            prompt hashes, criteria and your optional decision. Leave out private details.
          </p>
          <input type="file" accept=".json" onChange={(e) => setReveal(e.target.files?.[0] ?? null)} />
          <label>
            Release decision (optional)
            <textarea maxLength={1200} value={decision} onChange={(e) => setDecision(e.target.value)} />
          </label>
          <button
            disabled={!reveal || !!busy}
            onClick={async () => {
              setBusy("Checking commitment…");
              setError(null);
              try {
                const declaration = JSON.parse(await reveal!.text());
                if (declaration?.format !== "humanloop/evaluation/v1") throw Error("Choose reveal.json.");
                if (validateDeclaration(declaration) !== commitment(c.terms_text))
                  throw Error("This reveal does not match the campaign commitment.");
                await post(
                  "/api/campaigns/" + cid + "/evaluation",
                  { declaration, decision },
                  { "x-hl-requester": token },
                );
                location.hash = "/benchmark/" + cid;
              } catch (err) {
                setError(err);
              } finally {
                setBusy(null);
              }
            }}
          >
            Publish declaration and decision
          </button>
        </details>
      )}
      {!isRequester && !isArbiter && (
        <Notice kind="warn">This wallet is neither the campaign's requester nor its arbiter, so the contract will refuse challenges, rulings and closing.</Notice>
      )}
      {isArbiter && !isRequester && (
        <Notice kind="info">Connected as this campaign's <b>arbiter</b>. Disputed batches appear below for your ruling.</Notice>
      )}
      {!token && isRequester && (
        <Notice kind="warn">
          This browser doesn't have the requester key for this campaign (it is saved in the browser that created it), so row-level review and
          closing are hidden.{" "}
          {contract && (
            <label className="link">
              Restore it from a backup file
              <input type="file" accept="application/json,.json" hidden onChange={(e) => e.target.files?.[0] && restore(e.target.files[0])} />
            </label>
          )}
        </Notice>
      )}
      {token && contract && isRequester && (
        <p className="muted small">
          The requester key for this campaign is kept in this browser only. Closing with the gold reveal needs it.{" "}
          <button className="link" onClick={() => downloadJson(`humanloop-campaign-${cid}-requester-key.json`, requesterBackup(contract, cid, token))}>
            Download a backup
          </button>
        </p>
      )}
      {note && <Notice kind="ok">{note}</Notice>}
      <ErrorText error={error} />

      <div className="grid stats">
        <Stat label="Status" value={c.status} />
        <Stat label="Workers (unique ME IDs)" value={String(c.stats.n_unique_humans ?? 0)} />
        <Stat label="Paid tasks" value={`${c.stats.tasks_credited ?? 0} / ${c.max_tasks}`} />
        <Stat label="Escrow available" value={formatMec(l.escrow_available ?? "0")} />
        <Stat label="Pending review" value={formatMec(l.escrow_pending ?? "0")} />
        <Stat label="Paid to workers" value={formatMec(l.paid_total ?? "0")} />
      </div>

      {c.status === "open" && isRequester && c.n_enrollments === 0 && (
        <div className="card">
          <h3>Cancel campaign</h3>
          <p className="muted small">Nobody has enrolled yet, so you can cancel and recover 100% of the funded escrow and fee reserve.</p>
          <button className="danger" onClick={() => send("cancel campaign", { cancel_campaign: { cid } })} disabled={!!busy}>
            {busy ?? "Cancel and refund"}
          </button>
        </div>
      )}
      {canForceClose && (
        <div className="card">
          <h3>Force close (grace period ended)</h3>
          <p className="muted small">The deadline + grace window has passed. Anyone can close the campaign now to refund remaining escrow and write the certificate.</p>
          <button onClick={() => send("force close campaign", { force_close: { cid } })} disabled={!!busy}>
            {busy ?? "Force close"}
          </button>
        </div>
      )}
      {c.status === "open" && isRequester && token && (
        <div className="card">
          <h3>Close the campaign</h3>
          <p className="muted small">
            Closing reveals your gold set (checked against the commitment made at creation), refunds unused escrow and writes the dataset
            certificate. All batches must be settled, and either the deadline plus the proposal grace has passed or the escrow is used up.
          </p>
          {closeBlock && <p className="small">{closeBlock}</p>}
          <button onClick={close} disabled={!!busy || !!closeBlock}>
            {busy ?? "Close and certify"}
          </button>
        </div>
      )}
      {c.status === "closed" && (
        <div className="card">
          <h3>Data</h3>
          <div className="row gap wrap">
            <a className="button ghost" href={`/api/campaigns/${cid}/audit.json`}>
              Audit bundle
            </a>
            <a className="button ghost" href={`#/cert/${cid}`}>
              Verify and download JSONL
            </a>
          </div>
        </div>
      )}

      <h2>{token ? "Batches" : "Disputed batches"}</h2>
      {review === null ? (
        <p className="muted">Loading…</p>
      ) : !review.length ? (
        <p className="muted">
          {token
            ? "No batches yet. Batches appear here when workers confirm them and the coordinator proposes a round."
            : "No disputed batches right now."}
        </p>
      ) : (
        review.map((b) => (
          <BatchCard key={`${b.round}-${b.index}`} b={b} c={c} busy={!!busy} canChallenge={isRequester && b.status === "proposed"} isArbiter={isArbiter} send={send} />
        ))
      )}
    </>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="card stat">
      <div className="muted small">{label}</div>
      <div className="big">{value}</div>
    </div>
  );
}

function BatchCard({
  b,
  c,
  busy,
  canChallenge,
  isArbiter,
  send,
}: {
  b: ReviewBatch;
  c: Campaign;
  busy: boolean;
  canChallenge: boolean;
  isArbiter: boolean;
  send: (label: string, msg: unknown, funds?: { denom: string; amount: string }[]) => Promise<void>;
}) {
  const [cited, setCited] = useState<number[]>([]);
  const [reason, setReason] = useState("");
  const [open, setOpen] = useState(b.status === "disputed");
  const value = BigInt(c.reward_per_task) * BigInt(b.accepted);
  // Bond: at least challenge_bond_bps of the batch value, rounded up.
  const bond = (value * BigInt(c.challenge_bond_bps) + 9_999n) / 10_000n;
  const ch = b.challenge;
  const timedOut = !!ch?.challenged_at && c.resolve_timeout != null && Date.now() / 1000 > ch.challenged_at + c.resolve_timeout;
  return (
    <div className="card batch">
      <div className="row between wrap">
        <b>
          Round {b.round}, batch {b.index} · worker seat #{b.enrollment_id}
        </b>
        <span className={`pill ${b.status}`}>{b.status}</span>
      </div>
      <p className="muted small">
        {b.accepted}/{b.submitted} accepted · gold hit rate {pct(b.signals.gold_hit_rate)} · median {b.signals.median_ms == null ? "–" : `${Math.round(b.signals.median_ms / 1000)} s`} ·
        agreement with majority {pct(b.signals.agreement)} · value {formatMec(value)}
      </p>
      {ch && (
        <Notice kind={b.status === "disputed" ? "warn" : ch.outcome === "upheld" ? "bad" : "ok"}>
          <b>Challenge{ch.outcome ? ` (${ch.outcome})` : ""}:</b> cited rows {ch.rows.join(", ")} · "{ch.reason}"
          {ch.bond ? ` · bond ${formatMec(ch.bond)}` : ""}
        </Notice>
      )}
      <button className="ghost small" onClick={() => setOpen(!open)}>
        {open ? "Hide rows" : "Show rows"}
      </button>
      {open && (
        <table className="rows">
          <thead>
            <tr>
              {canChallenge && <th />}
              <th>#</th>
              <th>Prompt</th>
              <th>Chosen reply</th>
              <th>QA</th>
            </tr>
          </thead>
          <tbody>
            {b.rows.map((r) => {
              const isCited = !!ch?.rows.includes(r.row);
              return (
                <tr key={r.task_id} className={`${r.accepted ? "" : "rejected"} ${isCited ? "cited" : ""}`.trim()}>
                  {canChallenge && (
                    <td>
                      <input
                        type="checkbox"
                        checked={cited.includes(r.row)}
                        onChange={(e) => setCited(e.target.checked ? [...cited, r.row] : cited.filter((x) => x !== r.row))}
                      />
                    </td>
                  )}
                  <td>
                    {r.row}
                    {isCited && (
                      <span className="pill disputed" style={{ marginLeft: 6 }}>
                        cited
                      </span>
                    )}
                  </td>
                  <td className="clip">{r.prompt}</td>
                  <td className="clip">{r.chosen}</td>
                  <td className="small">
                    {r.gold ? "gold · " : ""}
                    {r.accepted ? "accepted" : r.reason}
                    {` · ${Math.round(r.elapsed_ms / 1000)} s`}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {canChallenge && open && (
        <div className="challenge">
          <input placeholder="Reason (shown to the arbiter)" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={280} />
          <button
            className="danger small"
            disabled={busy || !cited.length || !reason.trim()}
            onClick={() =>
              send(
                `challenge round ${b.round} batch ${b.index}`,
                { challenge_batch: { cid: c.cid, round: b.round, index: b.index, rows: cited.sort((x, y) => x - y), reason } },
                bond > 0n ? [{ denom: "umec", amount: bond.toString() }] : undefined,
              )
            }
          >
            Challenge {cited.length} row{cited.length === 1 ? "" : "s"} (bond {formatMec(bond)})
          </button>
          <p className="muted small">
            A challenge freezes this batch's payment until the arbiter rules. If upheld, the batch isn't paid and your bond comes back; if
            dismissed, the worker is paid and receives your bond.
          </p>
        </div>
      )}
      {b.status === "disputed" && (isArbiter || timedOut) && (
        <div className="row gap wrap" style={{ marginTop: 12 }}>
          {isArbiter && (
            <>
              <button
                className="danger small"
                disabled={busy}
                onClick={() => send(`uphold challenge (round ${b.round} batch ${b.index})`, { resolve: { cid: c.cid, round: b.round, index: b.index, upheld: true } })}
              >
                Uphold (reject batch &amp; refund bond)
              </button>
              <button
                className="small"
                disabled={busy}
                onClick={() => send(`dismiss challenge (round ${b.round} batch ${b.index})`, { resolve: { cid: c.cid, round: b.round, index: b.index, upheld: false } })}
              >
                Dismiss (pay worker &amp; award bond)
              </button>
            </>
          )}
          {timedOut && (
            <button
              className="ghost small"
              disabled={busy}
              onClick={() => send(`settle timeout (round ${b.round} batch ${b.index})`, { resolve_timeout: { cid: c.cid, round: b.round, index: b.index } })}
            >
              Settle arbiter timeout (pay worker)
            </button>
          )}
        </div>
      )}
    </div>
  );
}
