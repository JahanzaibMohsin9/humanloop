import { useEffect, useState } from "react";
import { Campaign, CanEnroll, formatMec, get } from "../api";
import { ErrorText, FAUCET, WALLET_INSTALL, useWallet } from "../App";

export { FAUCET };

export function Home() {
  const [campaigns, setCampaigns] = useState<Campaign[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    get<Campaign[]>("/api/campaigns").then(setCampaigns, setError);
  }, []);
  const now = Date.now() / 1000;
  const open = campaigns?.filter((c) => c.status === "open" && c.deadline > now) ?? [];
  // Past the deadline but not closed yet: payouts and the close are still to come.
  const finishing = campaigns?.filter((c) => c.status === "open" && c.deadline <= now) ?? [];
  const closed = campaigns?.filter((c) => c.status !== "open") ?? [];

  return (
    <>
      <section className="hero">
        <h1>Human judgment you can verify.</h1>
        <p>
          HumanLoop collects AI feedback (preference votes) where <b>every row is signed by a verified unique human</b>. The contract checks
          each worker's ME ID itself, pays only for work the worker confirmed, and publishes a certificate anyone can re-check.
        </p>
        <div className="flow">
          <div className="card">
            <div className="step-num">1. ME ID Gate</div>
            <p className="muted small">Contract queries ME DID on chain; active KYC ≥ floor, canonical address, 1 seat per human.</p>
          </div>
          <div className="card">
            <div className="step-num">2. Signed Answers</div>
            <p className="muted small">Per-campaign session key signs every choice and shuffled reply order with zero pop-ups.</p>
          </div>
          <div className="card">
            <div className="step-num">3. Receipted Pay</div>
            <p className="muted small">Escrow pays only worker-confirmed batch receipts after QA checks and challenge window.</p>
          </div>
          <div className="card">
            <div className="step-num">4. Open Verifier</div>
            <p className="muted small">Anyone audits every row, root, and gold reveal directly against a Meta Earth node.</p>
          </div>
        </div>
      </section>

      {campaigns && campaigns.length > 0 && <NetworkStats campaigns={campaigns} />}

      <JudgePanel firstOpen={open[0]} />

      <h2>Open campaigns</h2>
      <ErrorText error={error} />
      {campaigns === null && !error && <p className="muted">Loading…</p>}
      {campaigns && !open.length && <p className="muted">No open campaigns right now.</p>}
      <div className="grid">
        {open.map((c) => (
          <CampaignCard key={c.cid} c={c} />
        ))}
      </div>

      {finishing.length > 0 && (
        <>
          <h2>Finishing</h2>
          <p className="muted small">Past their deadline: no new answers. Pending payouts settle, then the requester closes and certifies.</p>
          <div className="grid">
            {finishing.map((c) => (
              <CampaignCard key={c.cid} c={c} />
            ))}
          </div>
        </>
      )}

      {closed.length > 0 && (
        <>
          <h2>Certified datasets</h2>
          <p className="muted small">Closed campaigns. Open a certificate to check the whole dataset in your browser; no wallet needed.</p>
          <div className="grid">
            {closed.map((c) => (
              <CampaignCard key={c.cid} c={c} />
            ))}
          </div>
        </>
      )}
    </>
  );
}

/** Totals read from the contract's own per-campaign counters (via the coordinator's campaign list). */
function NetworkStats({ campaigns }: { campaigns: Campaign[] }) {
  const sum = (f: (c: Campaign) => number) => campaigns.reduce((n, c) => n + f(c), 0);
  const paid = sum((c) => (c.stats.tasks_credited ?? 0) - (c.stats.gold_credited ?? 0));
  const seats = sum((c) => c.stats.n_unique_humans ?? 0);
  const certified = campaigns.filter((c) => c.status === "closed").length;
  const mec = sum((c) => Number(c.reward_per_task) * (c.stats.tasks_credited ?? 0));
  const items: Array<[string | number, string, string]> = [
    [campaigns.length, "campaigns on chain", "Funded through the HumanLoop contract on Meta Earth testnet"],
    [seats, "verified-human seats", "One seat per ME ID per campaign, checked by the contract"],
    [paid, "paid labels", "Accepted answers paid from escrow (hidden quality checks not counted)"],
    [formatMec(mec), "paid to workers", "Rewards released by finalized payout rounds"],
    [certified, "certified datasets", "Closed campaigns with an on-chain certificate anyone can re-check"],
  ];
  return (
    <div className="netstats" aria-label="Live totals from the contract">
      {items.map(([v, label, title]) => (
        <div key={label} title={title}>
          <b>{v}</b>
          <span>{label}</span>
        </div>
      ))}
    </div>
  );
}

function CampaignCard({ c }: { c: Campaign }) {
  const w = useWallet();
  const mine = w.address === c.requester;
  const isArbiter = !!c.arbiter && w.address === c.arbiter;
  const done = c.stats.tasks_credited ?? 0;
  const pctDone = c.max_tasks > 0 ? Math.min(100, Math.round((done / c.max_tasks) * 100)) : 0;
  const accepting = c.status === "open" && c.deadline > Date.now() / 1000;
  return (
    <div className="card campaign">
      <div className="row between">
        <span className={`pill ${c.status}`}>{c.status === "open" && !accepting ? "finishing" : c.status}</span>
        <span className="muted small">#{c.cid}</span>
      </div>
      <h3>{c.title}</h3>
      <p className="muted clamp">{c.instructions || "Compare two AI replies and pick the better one."}</p>
      <div className="progress" title={`${done} of ${c.max_tasks} tasks paid (${pctDone}%)`}>
        <div style={{ width: `${pctDone}%` }} />
      </div>
      <dl className="facts">
        <div>
          <dt>Pay per task</dt>
          <dd>{formatMec(c.reward_per_task)}</dd>
        </div>
        <div>
          <dt>Paid tasks</dt>
          <dd>
            {done} / {c.max_tasks}
          </dd>
        </div>
        <div>
          <dt>Workers</dt>
          <dd>{c.stats.n_unique_humans ?? 0} verified</dd>
        </div>
        <div>
          <dt>ME ID level</dt>
          <dd>≥ {c.min_kyc_level}</dd>
        </div>
      </dl>
      <div className="row gap">
        {accepting ? (
          <a className="button" href={`#/c/${c.cid}`}>
            Work on it
          </a>
        ) : c.status === "open" ? null : (
          <a className="button" href={`#/cert/${c.cid}`}>
            Certificate
          </a>
        )}
        {(mine || isArbiter) && (
          <a className="button ghost" href={`#/c/${c.cid}/manage`} title={mine ? "You created this campaign" : "You are the campaign arbiter"}>
            {mine ? "Manage" : "Arbiter"}
          </a>
        )}
        <a className="button ghost" href={`#/cert/${c.cid}`}>
          On-chain record
        </a>
      </div>
    </div>
  );
}

/** "Try it as a judge": a live checklist for evaluators using their own testnet accounts. */
function JudgePanel({ firstOpen }: { firstOpen?: Campaign }) {
  const w = useWallet();
  const [check, setCheck] = useState<CanEnroll | null>(null);
  useEffect(() => {
    setCheck(null);
    if (w.address && firstOpen) get<CanEnroll>(`/api/campaigns/${firstOpen.cid}/can-enroll?address=${w.address}`).then(setCheck, () => setCheck(null));
  }, [w.address, firstOpen?.cid]);

  const hasId = check ? check.code !== "no_me_id" && check.code !== "query_failed" : null;
  const levelOk = check?.kyc_level != null && check.min_kyc_level != null ? check.kyc_level >= check.min_kyc_level : null;
  const steps: Array<[string, boolean | null, React.ReactNode]> = [
    [
      "Meta Earth Wallet installed",
      w.installed,
      w.installed === false && (
        <span>
          <a href={WALLET_INSTALL} target="_blank" rel="noreferrer">
            Install the extension
          </a>
          , create a wallet and switch it to testnet, then reload this page.
        </span>
      ),
    ],
    ["Wallet connected", !!w.address, !w.address && w.installed && <button className="small" onClick={w.connect}>Connect</button>],
    [
      "ME ID found for this wallet",
      w.address ? hasId : null,
      w.address && hasId === false && (
        <span>
          Get a testnet ME ID at the{" "}
          <a href={FAUCET} target="_blank" rel="noreferrer">
            ME faucet
          </a>{" "}
          (choose Advanced verification), using this exact address.
        </span>
      ),
    ],
    [
      `ME ID level ≥ ${check?.min_kyc_level ?? 2} (Advanced)`,
      w.address && hasId ? levelOk : null,
      levelOk === false && "Upgrade to Advanced verification at the faucet.",
    ],
  ];
  return (
    <details className="card judge" open={!w.address}>
      <summary>
        <b>Try it as a judge</b> <span className="muted">· about 5 minutes with your own testnet wallet</span>
      </summary>
      <ol className="checklist">
        {steps.map(([label, ok, help]) => (
          <li key={label} className={ok === true ? "ok" : ok === false ? "bad" : ""}>
            <span className="mark">{ok === true ? "✓" : ok === false ? "✗" : "·"}</span>
            <span>
              {label}
              {help && <div className="help">{help}</div>}
            </span>
          </li>
        ))}
      </ol>
      <p className="muted small">
        Then open a campaign, read the terms and enroll: one transaction from your wallet (fee about 0.0001 MEC; the faucet gives 2 MEC a
        day). Answer a few tasks; confirm your batch; you are paid automatically after the review window. Optionally create your own small
        campaign as a requester.
      </p>
      <p className="muted small">
        On testnet, ME IDs come from ME's self-serve faucet and are simulated (no real identity check). On mainnet the same contract query
        reads real KYC.
      </p>
    </details>
  );
}
