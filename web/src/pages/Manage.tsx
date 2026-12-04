import { useCallback, useEffect, useState } from "react";
import { Campaign, formatMec, get, info, waitForTx } from "../api";
import { ConnectPrompt, ErrorText, Notice, useWallet } from "../App";
import { downloadJson, readBackup, requesterBackup, requesterToken, saveRequesterToken } from "../session";
import { execute } from "../wallet";

interface ReviewBatch {
  round: number;
  index: number;
  enrollment_id: number;
  batch_seq: number;
  status: string;
  submitted: number;
  accepted: number;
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
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);

  const load = useCallback(async () => {
    setC(await get<Campaign>(`/api/campaigns/${cid}`));
    if (token) setReview(await get<ReviewBatch[]>(`/api/campaigns/${cid}/review`, { "x-hl-requester": token }));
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
  if (!w.address) return <ConnectPrompt why="Connect the wallet that created this campaign." />;
  const isRequester = w.address === c.requester;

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
  const unsettled = BigInt(l.escrow_pending ?? "0") > 0n || BigInt(l.escrow_disputed ?? "0") > 0n;
  const early = Date.now() / 1000 <= closesAt && BigInt(l.escrow_available ?? "0") > 0n;
  const closeBlock = unsettled
    ? "Some batches are still in review or disputed. Closing opens once every batch is settled."
    : early
      ? `Closing opens on ${new Date(closesAt * 1000).toLocaleString()} (deadline plus the proposal grace), or earlier once every task is paid.`
      : null;
  return (
    <>
      <p className="muted small">
        Campaign #{cid} · <a href={`#/c/${cid}`}>worker view</a> · <a href={`#/cert/${cid}`}>on-chain record</a>
      </p>
      <h1>{c.title}</h1>
      {!isRequester && <Notice kind="warn">This wallet is not the campaign's requester, so the contract will refuse challenges and closing.</Notice>}
      {!token && (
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
            <a className="button" href={`/api/campaigns/${cid}/export.jsonl`}>
              Download JSONL (DPO pairs)
            </a>
            <a className="button ghost" href={`/api/campaigns/${cid}/audit.json`}>
              Audit bundle
            </a>
            <a className="button ghost" href={`#/cert/${cid}`}>
              Certificate and verifier
            </a>
          </div>
        </div>
      )}

      <h2>Batches</h2>
      {review === null ? (
        <p className="muted">{token ? "Loading…" : "Hidden without the requester key."}</p>
      ) : !review.length ? (
        <p className="muted">No batches yet. Batches appear here when workers confirm them and the coordinator proposes a round.</p>
      ) : (
        review.map((b) => <BatchCard key={`${b.round}-${b.index}`} b={b} c={c} busy={!!busy} canChallenge={isRequester && b.status === "proposed"} send={send} />)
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
  send,
}: {
  b: ReviewBatch;
  c: Campaign;
  busy: boolean;
  canChallenge: boolean;
  send: (label: string, msg: unknown, funds?: { denom: string; amount: string }[]) => Promise<void>;
}) {
  const [cited, setCited] = useState<number[]>([]);
  const [reason, setReason] = useState("");
  const [open, setOpen] = useState(false);
  const value = BigInt(c.reward_per_task) * BigInt(b.accepted);
  // Bond: at least challenge_bond_bps of the batch value, rounded up.
  const bond = (value * BigInt(c.challenge_bond_bps) + 9_999n) / 10_000n;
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
            {b.rows.map((r) => (
              <tr key={r.task_id} className={r.accepted ? "" : "rejected"}>
                {canChallenge && (
                  <td>
                    <input
                      type="checkbox"
                      checked={cited.includes(r.row)}
                      onChange={(e) => setCited(e.target.checked ? [...cited, r.row] : cited.filter((x) => x !== r.row))}
                    />
                  </td>
                )}
                <td>{r.row}</td>
                <td className="clip">{r.prompt}</td>
                <td className="clip">{r.chosen}</td>
                <td className="small">
                  {r.gold ? "gold · " : ""}
                  {r.accepted ? "accepted" : r.reason}
                  {` · ${Math.round(r.elapsed_ms / 1000)} s`}
                </td>
              </tr>
            ))}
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
    </div>
  );
}
