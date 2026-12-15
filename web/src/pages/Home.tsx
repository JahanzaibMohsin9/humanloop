import { ArrowRight, ArrowUpRight, FileCheck2, Layers, ListChecks, Users, Plus, ScanLine } from "lucide-react";
import { Replay, Wave } from "./Replay";
import { useEffect, useState } from "react";
import { Campaign, CanEnroll, formatMec, get } from "../api";
import { ErrorText, FAUCET, WALLET_INSTALL, useWallet } from "../App";

export { FAUCET };

export function Home({ browse = false }: { browse?: boolean }) {
  const [campaigns, setCampaigns] = useState<Campaign[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    get<Campaign[]>("/api/campaigns").then(setCampaigns, setError);
  }, []);
  const now = Date.now() / 1000;
  const open = campaigns?.filter((c) => c.status === "open" && c.deadline > now) ?? [];
  // Past the deadline but not closed yet: payouts and the close are still to come.
  const finishing = campaigns?.filter((c) => c.status === "open" && c.deadline <= now) ?? [];
  const closed = campaigns?.filter((c) => c.status === "closed") ?? [];
  const cancelled = campaigns?.filter((c) => c.status === "cancelled") ?? [];

  const [view, setView] = useState("All");
  useEffect(() => setView("All"), [browse]);
  const show = (label: string) => view === "All" || label === view;
  const tabs = ["All", "Open", "Certified"];
  return (
    <>
      {!browse && (
        <section className="hero">
          <Wave />
          <div className="shell stage">
            <div className="intro">
              <span className="kicker">
                <span /> Built on Meta Earth
              </span>
              <h1>
                AI feedback
                <br />
                you can <em>verify.</em>
              </h1>
              <p>
                Collect signed votes from ME ID holders, pay reviewers in MEC, and check every answer against the
                blockchain.
              </p>
              <div className="hero-actions">
                <a href="#/judge" className="button">
                  <ScanLine />
                  Judge Mode
                </a>
                <a href="#/preview" className="button ghost">
                  Try labeling <ArrowRight />
                </a>
              </div>
              <small>
                Wallet-free · 2 min tour &nbsp;{" "}
                <a className="submission-link" href="#/submission">
                  Submission guide ↗
                </a>
              </small>
            </div>
            <Replay />
          </div>
        </section>
      )}
      <section className="catalog">
        <NetworkStats campaigns={campaigns} />
        <div className="catalog-heading">
          {browse ? <h1>Campaigns</h1> : <h2>Campaigns</h2>}
          <a className="button" href="#/new">
            <Plus />
            New campaign
          </a>
        </div>
        <div className="catalog-tools">
          <div role="group" aria-label="Filter campaigns" className="filters">
            {tabs.map((t) => (
              <button key={t} aria-pressed={view === t} onClick={() => setView(t)}>
                {t}
              </button>
            ))}
          </div>
          <span className="muted small">Meta Earth testnet · Simulated IDs</span>
        </div>
        {browse && <JudgePanel firstOpen={open[0]} />}
        <ErrorText error={error} />
        {campaigns === null && !error && <p className="muted">Loading…</p>}
        {show("Open") && (
          <>
            {campaigns && !open.length && <p className="muted">No open campaigns right now.</p>}
            <div className="grid">
              {open.map((c) => (
                <CampaignCard key={c.cid} c={c} />
              ))}
            </div>
          </>
        )}
        {show("Open") && finishing.length > 0 && (
          <>
            <h2>Finishing</h2>
            <p className="muted small">
              Past their deadline: no new answers. Pending payouts settle, then the requester closes and certifies.
            </p>
            <div className="grid">
              {finishing.map((c) => (
                <CampaignCard key={c.cid} c={c} />
              ))}
            </div>
          </>
        )}

        {show("Certified") && closed.length > 0 && (
          <>
            <h2>Certified datasets</h2>
            <p className="muted small">
              Closed campaigns. Open a certificate to check the whole dataset in your browser; no wallet needed.
            </p>
            <div className="grid">
              {closed.map((c) => (
                <CampaignCard key={c.cid} c={c} />
              ))}
            </div>
          </>
        )}
        {view === "All" && cancelled.length > 0 && (
          <details className="card">
            <summary>Cancelled campaigns</summary>
            {cancelled.map((c) => (
              <p key={c.cid}>
                <a href={`#/cert/${c.cid}`}>
                  {c.title} · #{c.cid}
                </a>
              </p>
            ))}
          </details>
        )}
        {view === "Certified" && campaigns && !closed.length && <p>No certified datasets yet.</p>}
      </section>
    </>
  );
}

function NetworkStats({ campaigns }: { campaigns: Campaign[] | null }) {
  const [metrics, setMetrics] = useState<ReturnType<typeof import("./saved").loadEvidence>["metrics"]>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    import("./saved")
      .then(({ loadEvidence }) => {
        if (active) setMetrics(loadEvidence().metrics);
      })
      .catch(() => setFailed(true));
    return () => {
      active = false;
    };
  }, []);
  const icons = [Layers, FileCheck2, Users, ListChecks];
  const open = campaigns?.filter((c) => c.status === "open") ?? [];
  const paid = open.reduce((n, c) => n + (c.stats.tasks_credited ?? 0) - (c.stats.gold_credited ?? 0), 0);
  const mec = campaigns?.reduce((n, c) => n + BigInt(c.ledger.paid_total ?? "0"), 0n);
  return (
    <>
      <div className="netstats certified-stats" aria-label="Verified saved campaigns">
        {metrics ? (
          metrics.map(([label, value], i) => {
            const Icon = icons[i];
            return (
              <div key={label}>
                <Icon />
                <b>{value}</b>
                <span>{label}</span>
              </div>
            );
          })
        ) : (
          <p role="status">{failed ? "Saved evidence could not be verified." : "Verifying saved evidence…"}</p>
        )}
      </div>
      <div className="home-links">
        <a href="#/evidence">Saved testnet evidence · 14 Dec 2026 ↗</a>
        <a href="#/timeline">Evidence timeline ↗</a>
        <a href="#/playground">Developer Playground ↗</a>
      </div>
      {campaigns && (
        <details className="live-summary">
          <summary>
            Live testnet activity · {open.length} open {open.length === 1 ? "campaign" : "campaigns"} · {paid}{" "}
            additional paid votes
          </summary>
          <p>
            Open campaigns are outside the certified totals above. Across all {campaigns.length} campaigns the contract
            has paid {formatMec(mec ?? 0n)} in rewards, including quality checks. A testnet ID can participate in
            several campaigns.
          </p>
          {open.map((c) => (
            <a key={c.cid} href={"#/c/" + c.cid}>
              #{c.cid} · {c.title} ↗
            </a>
          ))}
        </details>
      )}
    </>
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
          <dd>
            {c.stats.n_unique_humans ?? 0} {c.stats.n_unique_humans === 1 ? "ME ID" : "ME IDs"}
          </dd>
        </div>
        <div>
          <dt>ME ID level</dt>
          <dd>≥ {c.min_kyc_level}</dd>
        </div>
      </dl>
      <div className="row gap wrap">
        {accepting ? (
          <a className="button" href={`#/c/${c.cid}`}>
            Work on it
          </a>
        ) : c.status === "open" ? null : (
          <a className="button" href={`#/cert/${c.cid}`}>
            Verify dataset <ArrowUpRight />
          </a>
        )}
        {(mine || isArbiter) && (
          <a
            className="button ghost"
            href={`#/c/${c.cid}/manage`}
            title={mine ? "You created this campaign" : "You are the campaign arbiter"}
          >
            {mine ? "Manage" : "Arbiter"}
          </a>
        )}
        {accepting && (
          <a className="button ghost" href={`#/cert/${c.cid}`}>
            On-chain record
          </a>
        )}
      </div>
    </div>
  );
}

/** "Wallet setup for paid tasks": a live checklist for evaluators using their own testnet accounts. */
function JudgePanel({ firstOpen }: { firstOpen?: Campaign }) {
  const w = useWallet();
  const [check, setCheck] = useState<CanEnroll | null>(null);
  useEffect(() => {
    setCheck(null);
    if (w.address && firstOpen)
      get<CanEnroll>(`/api/campaigns/${firstOpen.cid}/can-enroll?address=${w.address}`).then(setCheck, () =>
        setCheck(null),
      );
  }, [w.address, firstOpen?.cid]);

  const hasId = check ? check.code !== "no_me_id" && check.code !== "query_failed" : null;
  const levelOk =
    check?.kyc_level != null && check.min_kyc_level != null ? check.kyc_level >= check.min_kyc_level : null;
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
    [
      "Wallet connected",
      !!w.address,
      !w.address && w.installed && (
        <button className="small" onClick={w.connect}>
          Connect
        </button>
      ),
    ],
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
    <details className="card judge">
      <summary>
        <b>Wallet setup for paid tasks</b> <span className="muted">· about 5 minutes with your own testnet wallet</span>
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
        Then open a campaign, read the terms and enroll: one transaction from your wallet (fee about 0.0001 MEC; the
        faucet gives 2 MEC a day). Answer a few tasks; confirm your batch; you are paid automatically after the review
        window. Optionally create your own small campaign as a requester.
      </p>
      <p className="muted small">
        On testnet, ME IDs come from ME's self-serve faucet and are simulated (no real identity check). On mainnet the
        same contract query reads real KYC.
      </p>
    </details>
  );
}
