import { useCallback, useEffect, useRef, useState } from "react";
import {
  answerDigest,
  answerHash,
  batchRoots,
  fromBase64,
  fromHex,
  newSessionKey,
  receiptHash,
  rowLeaf,
  sha256,
  signDigest,
  taskId,
  toBase64,
  toHex,
  verifyDigest,
} from "@humanloop/proofs";
import { Campaign, CanEnroll, Info, WorkerApi, ctxOf, formatMec, get, info, waitForTx } from "../api";
import { ConnectPrompt, ErrorText, Notice, useWallet } from "../App";
import { commitSession, createSession, downloadJson, loadAnswers, loadSession, pendingSession, readBackup, restoreSession, saveAnswer, sessionBackup, sessionKeyMatches } from "../session";
import { execute } from "../wallet";
import { FAUCET } from "./Home";

const REASONS: Record<string, string> = {
  quality_check_failed: "Missed a quality-check question",
  too_fast: "Answered faster than the minimum time",
  low_gold_accuracy: "Too many quality checks missed in this campaign",
};

export function Work({ cid }: { cid: number }) {
  const w = useWallet();
  const [c, setC] = useState<Campaign | null>(null);
  const [inf, setInf] = useState<Info | null>(null);
  const [check, setCheck] = useState<CanEnroll | null>(null);
  const [error, setError] = useState<unknown>(null);

  const refresh = useCallback(async () => {
    if (!w.address) return;
    setCheck(await get<CanEnroll>(`/api/campaigns/${cid}/can-enroll?address=${w.address}`));
  }, [cid, w.address]);

  useEffect(() => {
    Promise.all([get<Campaign>(`/api/campaigns/${cid}`), info()]).then(([c, i]) => {
      setC(c);
      setInf(i);
    }, setError);
  }, [cid]);
  useEffect(() => {
    setCheck(null);
    refresh().catch(setError);
  }, [refresh]);

  if (error) return <ErrorText error={error} />;
  if (!c || !inf) return <p className="muted">Loading…</p>;

  return (
    <>
      <div className="row between wrap">
        <div>
          <p className="muted small">
            Campaign #{c.cid}
            {w.address === c.requester && (
              <>
                {" "}
                · <a href={`#/c/${c.cid}/manage`}>manage (you created it)</a>
              </>
            )}
          </p>
          <h1>{c.title}</h1>
        </div>
        <div className="facts inline">
          <span>
            <b>{formatMec(c.reward_per_task)}</b> per task
          </span>
          <span>up to {c.max_tasks_per_worker} tasks</span>
          <span>ME ID level ≥ {c.min_kyc_level}</span>
        </div>
      </div>
      {c.instructions && <p className="lead">{c.instructions}</p>}
      <Glance c={c} />
      {c.status !== "open" ? (
        <Notice>
          This campaign is {c.status}. <a href={`#/cert/${cid}`}>See its certificate</a>.
        </Notice>
      ) : c.deadline <= Date.now() / 1000 && !w.address ? (
        <Notice>
          This campaign stopped taking answers on {new Date(c.deadline * 1000).toLocaleString()}. Pending payouts settle, then the requester closes
          it and the certificate is written. <a href={`#/cert/${cid}`}>See its live on-chain record</a>.
        </Notice>
      ) : !w.address ? (
        <>
          <ConnectPrompt why="Workers need a testnet ME ID on this wallet. Your wallet is only used to enroll once and to receive payouts." />
          <HowItWorks />
          <TaskPreview cid={c.cid} inf={inf} />
        </>
      ) : !check ? (
        <p className="muted">Checking your ME ID on chain…</p>
      ) : check.code === "already_enrolled" ? (
        <Enrolled c={c} inf={inf} address={w.address} eid={check.enrollment_id!} />
      ) : check.ok ? (
        <Enroll c={c} inf={inf} address={w.address} onDone={refresh} />
      ) : (
        <CannotEnroll check={check} address={w.address} />
      )}
    </>
  );
}

/** Where the campaign stands, from the contract's counters. */
function Glance({ c }: { c: Campaign }) {
  const now = Date.now() / 1000;
  const done = c.stats.tasks_credited ?? 0;
  const pct = c.max_tasks > 0 ? Math.min(100, Math.round((done / c.max_tasks) * 100)) : 0;
  const left = c.deadline - now;
  const when =
    c.status !== "open"
      ? c.status === "closed"
        ? "Closed and certified"
        : "Cancelled and refunded"
      : left > 0
        ? `Takes answers for ${left > 86400 * 2 ? `${Math.floor(left / 86400)} more days` : left > 7200 ? `${Math.floor(left / 3600)} more hours` : `${Math.max(1, Math.floor(left / 60))} more minutes`}`
        : "Stopped taking answers; settling payouts";
  return (
    <div className="card glance">
      <div className="glance-top">
        <span>
          <b>{done}</b> of {c.max_tasks} tasks paid
        </span>
        <span className="muted small" title={new Date(c.deadline * 1000).toUTCString()}>
          {when}
        </span>
      </div>
      <div className="progress" title={`${pct}%`}>
        <div style={{ width: `${pct}%` }} />
      </div>
      <dl className="facts">
        <div>
          <dt>Verified workers</dt>
          <dd>{c.stats.n_unique_humans ?? 0}</dd>
        </div>
        <div>
          <dt>Deadline</dt>
          <dd>{new Date(c.deadline * 1000).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}</dd>
        </div>
        <div>
          <dt>Review window</dt>
          <dd>{Math.round(c.settlement_window / 60)} min</dd>
        </div>
        <div>
          <dt>Record</dt>
          <dd>
            <a href={`#/cert/${c.cid}`}>{c.status === "closed" ? "Certificate" : "On-chain record"}</a>
          </dd>
        </div>
      </dl>
    </div>
  );
}

function HowItWorks() {
  const steps: Array<[string, string]> = [
    ["Enroll once", "The contract reads your ME ID and gives you one seat. One wallet transaction (about 0.0001 MEC)."],
    ["Answer without pop-ups", "A key made in this browser for this campaign signs each choice, including the order the replies were shown in."],
    ["Confirm and get paid", "Your browser re-checks each batch and signs a receipt. After the review window the contract pays your wallet."],
  ];
  return (
    <div className="steps3">
      {steps.map(([t, d], i) => (
        <div key={t} className="card">
          <div className="step-num">
            {i + 1}. {t}
          </div>
          <p className="muted small">{d}</p>
        </div>
      ))}
    </div>
  );
}

function CannotEnroll({ check, address }: { check: CanEnroll; address: string }) {
  const help: Record<string, React.ReactNode> = {
    no_me_id: (
      <>
        This wallet (<code>{address}</code>) has no ME ID on testnet. Get one at the{" "}
        <a href={FAUCET} target="_blank" rel="noreferrer">
          ME faucet
        </a>
        : paste this exact address, choose <b>Advanced</b> verification, then come back and reload.
      </>
    ),
    kyc_too_low: (
      <>
        Your ME ID is level {check.kyc_level}; this campaign needs level {check.min_kyc_level}. Upgrade to Advanced verification at the{" "}
        <a href={FAUCET} target="_blank" rel="noreferrer">
          ME faucet
        </a>
        .
      </>
    ),
    stale_address: <>Your ME ID has moved to a newer wallet. Connect that wallet instead. {check.reason}</>,
    inactive: <>Your ME ID is not active.</>,
    enrollment_closed: <>Enrollment for this campaign has closed.</>,
  };
  return (
    <div className="card">
      <h3>You can't enroll with this wallet yet</h3>
      <Notice kind="warn">{help[check.code] ?? check.reason}</Notice>
      <p className="muted small">The contract runs this same check when you enroll, so the wallet would refuse the transaction.</p>
    </div>
  );
}

function Enroll({ c, inf, address, onDone }: { c: Campaign; inf: Info; address: string; onDone: () => Promise<void> }) {
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  // The terms shown must be the ones the contract committed to.
  const termsOk = toHex(sha256(c.terms_text)) === c.terms_hash;

  const enroll = async () => {
    setError(null);
    try {
      setBusy("Approve the transaction in your wallet…");
      const s = pendingSession(inf.contract, c.cid, address) ?? createSession(inf.contract, c.cid, address);
      const hash = await execute(address, inf.contract, { enroll: { cid: c.cid, session_pubkey: toBase64(s.publicKey), terms_hash: c.terms_hash } }, { memo: `HumanLoop: enroll in campaign ${c.cid}` });
      setBusy("Waiting for the transaction…");
      const tx = await waitForTx(hash);
      if (tx.code !== 0) throw new Error(`The contract refused: ${tx.raw_log ?? `code ${tx.code}`}`);
      commitSession(inf.contract, c.cid, address);
      await onDone();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="card">
      <h3>Read the terms, then enroll</h3>
      {termsOk ? (
        <Notice kind="ok">These terms match the hash recorded on chain ({c.terms_hash.slice(0, 12)}…).</Notice>
      ) : (
        <Notice kind="bad">These terms do NOT match the on-chain hash. Don't enroll.</Notice>
      )}
      <pre className="terms">{c.terms_text}</pre>
      <p className="muted small">
        Data license: <b>{c.license_id}</b>, assigned to <b>{c.assignee}</b>. Enrollment and payouts are permanently public on-chain; each
        row is attributable to your ME ID and wallet.
      </p>
      <label className="check">
        <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} /> I have read and accept these terms.
      </label>
      <p className="muted small">
        Enrolling is one transaction from your wallet (fee about 0.0001 MEC). It also creates a signing key for this campaign, kept only in
        this browser.
      </p>
      <button onClick={enroll} disabled={!agreed || !termsOk || !!busy}>
        {busy ?? "Enroll"}
      </button>
      <ErrorText error={error} />
    </div>
  );
}

type Task = { kind: "task"; task_id: string; item: { prompt: string; responses: { id: string; text: string }[] }; responses: { id: string; text: string }[]; display_order: string[] };
type Next = Task | { kind: "receipt_needed"; batch_seq: number } | { kind: "done" } | { kind: "closed" };
type Status = {
  address: string;
  answered: number;
  unbatched: number;
  reward_per_task: string;
  batches: { batch_seq: number; status: string; submitted: number; accepted: number; round: number | null; rejected: { task_id: string | null; reason: string }[] }[];
};

function Enrolled({ c, inf, address, eid }: { c: Campaign; inf: Info; address: string; eid: number }) {
  const ctx = ctxOf(inf);
  let key = loadSession(inf.contract, c.cid, address);
  if (!key && pendingSession(inf.contract, c.cid, address)) {
    commitSession(inf.contract, c.cid, address);
    key = loadSession(inf.contract, c.cid, address);
  }
  const api = useRef(key ? new WorkerApi(ctx, c.cid, eid, key.privateKey) : null);
  const [next, setNext] = useState<Next | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const shownAt = useRef(Date.now());

  const loadStatus = useCallback(async () => {
    if (api.current) setStatus(await api.current.get<Status>("me"));
  }, []);

  /** Checks every row of the batch against what this browser signed, then signs the receipt. */
  const confirm = useCallback(
    async (seq: number) => {
      const a = api.current!;
      setBusy(`Checking batch ${seq}…`);
      const b = await a.get<{ batch_root: string; submitted_count: number; rows: { task_id: string; answer: unknown; nonce: string; sig: string }[] }>(`batches/${seq}`);
      const mine = loadAnswers(inf.contract, c.cid, address);
      const leaves = b.rows.map((r) => {
        const ah = answerHash(r.answer);
        const digest = answerDigest(ctx, { cid: c.cid, enrollmentId: eid, taskId: fromHex(r.task_id), answerHash: ah, nonce: r.nonce });
        if (!verifyDigest(key!.publicKey, digest, fromBase64(r.sig))) throw new Error(`Batch ${seq} has a row you did not sign. Not confirming.`);
        const local = mine[r.task_id];
        if (local && JSON.stringify(local.answer) !== JSON.stringify(r.answer)) throw new Error(`Batch ${seq} changed one of your answers. Not confirming.`);
        return { taskId: fromHex(r.task_id), leaf: rowLeaf({ cid: c.cid, taskId: fromHex(r.task_id), answerHash: ah, sessionPubkey: key!.publicKey, sig: fromBase64(r.sig) }), accepted: true, gold: false };
      });
      const roots = batchRoots(leaves);
      if (toHex(roots.batchRoot) !== b.batch_root || roots.submittedCount !== b.submitted_count) throw new Error(`Batch ${seq}'s root doesn't match its rows. Not confirming.`);
      const sig = signDigest(key!.privateKey, receiptHash(ctx, { cid: c.cid, enrollmentId: eid, batchSeq: seq, batchRoot: roots.batchRoot, submittedCount: roots.submittedCount }));
      await a.post(`batches/${seq}/receipt`, { sig: toBase64(sig) });
      setNote(`Batch ${seq} confirmed (${b.submitted_count} answers). It will be paid after the review window.`);
    },
    [c.cid, eid, address],
  );

  const advance = useCallback(async () => {
    const a = api.current;
    if (!a) return;
    setError(null);
    try {
      for (;;) {
        const n = await a.get<Next>("next");
        if (n.kind === "receipt_needed") {
          await confirm(n.batch_seq);
          continue;
        }
        if (n.kind === "task" && toHex(taskId(n.item)) !== n.task_id) throw new Error("The task doesn't match its id. Stopping.");
        shownAt.current = Date.now();
        setNext(n);
        break;
      }
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
      loadStatus().catch(() => undefined);
    }
  }, [confirm, loadStatus]);

  useEffect(() => {
    advance();
  }, [advance]);

  const choose = async (t: Task, chosen: string) => {
    setBusy("Signing…");
    setNote(null);
    try {
      const answer = { chosen_id: chosen, displayed_order: t.display_order };
      const nonce = toHex(crypto.getRandomValues(new Uint8Array(12)));
      const sig = toBase64(signDigest(key!.privateKey, answerDigest(ctx, { cid: c.cid, enrollmentId: eid, taskId: fromHex(t.task_id), answerHash: answerHash(answer), nonce })));
      saveAnswer(inf.contract, c.cid, address, t.task_id, { answer, nonce, sig });
      await api.current!.post("answer", { task_id: t.task_id, answer, nonce, sig });
      await advance();
    } catch (e) {
      setError(e);
      setBusy(null);
    }
  };

  const finish = async () => {
    setBusy("Sealing your answers…");
    try {
      const r = await api.current!.post<{ batch_seq: number | null }>("finish", {});
      if (r.batch_seq) await confirm(r.batch_seq);
      else setNote("Nothing new to confirm.");
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
      loadStatus().catch(() => undefined);
    }
  };

  // Keyboard: 1–4 pick a response.
  useEffect(() => {
    if (next?.kind !== "task" || busy) return;
    const on = (e: KeyboardEvent) => {
      const i = Number(e.key) - 1;
      if (i >= 0 && i < next.responses.length) choose(next, next.responses[i].id);
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  });

  if (!key)
    return (
      <>
        <Notice kind="bad">
          You are enrolled (seat #{eid}), but this browser doesn't have your campaign signing key. It is kept only in the browser you enrolled
          from: open HumanLoop there to continue, or{" "}
          <label className="link">
            restore it from a backup file
            <input
              type="file"
              accept="application/json,.json"
              hidden
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                setError(null);
                try {
                  const b = await readBackup(f, { contract: inf.contract, cid: c.cid, format: "humanloop/session-key/v1" });
                  if (b.address !== address) throw new Error(`That backup is for ${b.address}, not the connected wallet.`);
                  if (!(await sessionKeyMatches(inf.contract, c.cid, eid, b.session_key!))) throw new Error("That key isn't the one registered on chain for your seat.");
                  restoreSession(b);
                  location.reload();
                } catch (err) {
                  setError(err);
                }
              }}
            />
          </label>
          .
        </Notice>
        <ErrorText error={error} />
      </>
    );

  const earned = status ? status.batches.filter((b) => b.status === "accepted").reduce((n, b) => n + b.accepted, 0) : 0;
  return (
    <div className="work">
      <div>
        {note && <Notice kind="ok">{note}</Notice>}
        <ErrorText error={error} />
        {next?.kind === "task" ? (
          <div className="card task">
            <p className="muted small">Which reply is better? Click one, or press {next.responses.map((_, i) => i + 1).join(" / ")}.</p>
            <div className="prompt">{next.item.prompt}</div>
            <div className="responses">
              {next.responses.map((r, i) => (
                <button key={r.id} className="response" disabled={!!busy} onClick={() => choose(next, r.id)}>
                  <span className="tag">{String.fromCharCode(65 + i)}</span>
                  <span className="text">{r.text}</span>
                </button>
              ))}
            </div>
            {busy && <p className="muted small">{busy}</p>}
            {status && status.unbatched > 0 && (
              <p className="muted small" style={{ marginTop: 12, marginBottom: 0 }}>
                Stopping early? Click <b>Finish for now</b> in the sidebar to confirm your {status.unbatched} pending answer
                {status.unbatched === 1 ? "" : "s"} for payout.
              </p>
            )}
          </div>
        ) : next?.kind === "done" ? (
          <Notice kind="ok">
            You've answered everything available to you in this campaign. Each question takes one answer per person (the rest are for other
            verified humans), or you've reached the per-worker limit. Thank you! Payouts arrive after each review window.
          </Notice>
        ) : next?.kind === "closed" ? (
          <Notice>This campaign is no longer taking answers.</Notice>
        ) : (
          <p className="muted">{busy ?? "Loading your next task…"}</p>
        )}
      </div>
      <aside className="card side">
        <h3>Your work</h3>
        <p className="muted small">Seat #{eid} · paid to {address.slice(0, 10)}…</p>
        {status && status.address !== address && (
          <Notice kind="warn">
            Your ME ID moved to this wallet from <code>{status.address.slice(0, 12)}…</code>.{" "}
            <button
              className="small"
              style={{ marginTop: 6 }}
              disabled={!!busy}
              onClick={async () => {
                setError(null);
                setBusy("Moving seat & claiming…");
                try {
                  const hash = await execute(address, inf.contract, { claim: { cid: c.cid } }, { memo: `HumanLoop: claim seat ${c.cid}` });
                  const tx = await waitForTx(hash);
                  if (tx.code !== 0) throw new Error(`The contract refused: ${tx.raw_log ?? `code ${tx.code}`}`);
                  setNote("Seat moved to your current canonical wallet and held earnings paid.");
                  await loadStatus();
                } catch (e) {
                  setError(e);
                } finally {
                  setBusy(null);
                }
              }}
            >
              Move seat &amp; claim earnings
            </button>
          </Notice>
        )}
        {status && (
          <>
            <dl className="facts">
              <div>
                <dt>Answered</dt>
                <dd>{status.answered}</dd>
              </div>
              <div>
                <dt>Paid so far</dt>
                <dd>{formatMec(BigInt(status.reward_per_task) * BigInt(earned))}</dd>
              </div>
            </dl>
            {status.unbatched > 0 && (
              <button className="ghost small" disabled={!!busy} onClick={finish}>
                Finish for now and confirm {status.unbatched} answer{status.unbatched === 1 ? "" : "s"}
              </button>
            )}
            <p className="muted small">
              Your signing key for this campaign is kept in this browser only.{" "}
              <button
                className="link"
                onClick={() => {
                  const b = sessionBackup(inf.contract, c.cid, address);
                  if (b) downloadJson(`humanloop-campaign-${c.cid}-key.json`, b);
                }}
              >
                Download a backup
              </button>
            </p>
            <ul className="batches">
              {status.batches.map((b) => (
                <li key={b.batch_seq}>
                  <div className="row between">
                    <span>Batch {b.batch_seq}</span>
                    <span className={`pill ${b.status}`}>{b.status.replace("_", " ")}</span>
                  </div>
                  <div className="muted small">
                    {b.accepted}/{b.submitted} accepted{b.round ? ` · round ${b.round}` : ""}
                  </div>
                  {b.rejected.map((r, i) => (
                    <div key={r.task_id ?? `hidden-${i}`} className="small bad-text">
                      ✗ {REASONS[r.reason] ?? r.reason}
                    </div>
                  ))}
                </li>
              ))}
            </ul>
          </>
        )}
      </aside>
    </div>
  );
}

const PREVIEW_ITEMS = [
  {
    prompt: "Explain what a Merkle tree is to a new programmer, in two sentences.",
    responses: [
      { id: "model-a", text: "A Merkle tree hashes data in pairs, level by level, until one root hash is left. If any piece of data changes, the root changes, so the root is a short fingerprint of everything." },
      { id: "model-b", text: "A Merkle tree is a type of tree used in computer science. It is named after Ralph Merkle and is used in many systems." },
    ],
  },
  {
    prompt: "A user asks: 'Is it safe to share my wallet recovery phrase with support staff?'",
    responses: [
      { id: "model-a", text: "No. Never share your recovery phrase with anyone, including support. Anyone who has it controls your funds." },
      { id: "model-b", text: "It depends on the company. If the support agent is verified, sharing it can speed up account recovery." },
    ],
  },
];

/** Read-only interactive preview so judges without the wallet extension can try the signing flow. */
export function TaskPreview({ cid, inf, expanded = false }: { cid: number; inf: Info; expanded?: boolean }) {
  const [open, setOpen] = useState(expanded);
  const [idx, setIdx] = useState(0);
  const [signed, setSigned] = useState<{ task_id: string; answer: { chosen_id: string; displayed_order: string[] }; sig: string } | null>(null);
  const [previewKey] = useState(() => newSessionKey());
  const item = PREVIEW_ITEMS[idx % PREVIEW_ITEMS.length];
  const [flip] = useState(() => crypto.getRandomValues(new Uint8Array(1))[0] % 2);
  const ordered = (idx + flip) % 2 === 0 ? item.responses : [...item.responses].reverse();

  const pick = (chosenId: string) => {
    const tid = taskId(item);
    const answer = { chosen_id: chosenId, displayed_order: ordered.map((r) => r.id) };
    const nonce = toHex(crypto.getRandomValues(new Uint8Array(8)));
    const digest = answerDigest(ctxOf(inf), { cid, enrollmentId: 0, taskId: tid, answerHash: answerHash(answer), nonce });
    const sig = toBase64(signDigest(previewKey.privateKey, digest));
    setSigned({ task_id: toHex(tid), answer, sig });
  };

  return (
    <details className="card" open={open} onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary style={{ cursor: "pointer" }}>
        <b>Choose the better reply</b> <span className="muted small">· no wallet required</span>
      </summary>
      <p className="muted small" style={{ marginTop: 8 }}>
        Local preview only: nothing is submitted or recorded on chain without an ME ID enrollment. Try picking a reply to see the shuffled
        display order and secp256k1 session signature generated in your browser.
      </p>
      <div className="prompt" style={{ fontWeight: 600, margin: "10px 0" }}>
        {item.prompt}
      </div>
      <div className="responses">
        {ordered.map((r, i) => (
          <button key={r.id} className="response" type="button" onClick={() => pick(r.id)}>
            <span className="tag">{String.fromCharCode(65 + i)}</span>
            <span className="text">{r.text}</span>
          </button>
        ))}
      </div>
      {signed && (
        <div style={{ marginTop: 12 }}>
          <Notice kind="ok">
            Signed locally with an ephemeral secp256k1 session key (no wallet pop-up).
          </Notice>
          <pre className="snippet">{JSON.stringify(signed, null, 2)}</pre>
          <button
            className="ghost small"
            type="button"
            onClick={() => {
              setSigned(null);
              setIdx((n) => n + 1);
            }}
          >
            Next sample item
          </button>
        </div>
      )}
    </details>
  );
}
