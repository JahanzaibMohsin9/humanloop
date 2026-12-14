import { useEffect, useState } from "react";
import {
  ArrowUpRight,
  BadgeCheck,
  CircleAlert,
  Fingerprint,
  LoaderCircle,
  PencilLine,
  RotateCcw,
  ShieldCheck,
  TriangleAlert,
} from "lucide-react";
import { type AuditBundle, type OnChain, changeVote, readOnChain, tallyPreferences, verifyBundle } from "@humanloop/proofs";
import snapshot from "../../../packages/proofs/test-vectors/campaign7.json" with {type:"json"};
import { PINNED } from "../network";

function evaluate(bundle: AuditBundle, chain: OnChain) {
  if (
    chain.source?.contract !== PINNED.contract ||
    chain.source.chain_id !== PINNED.chainId ||
    chain.campaign.id !== 7 ||
    !chain.certificate?.gold_revealed
  )
    throw new Error("Unexpected record");
  const report = verifyBundle(bundle, chain);
  if (!report.ok) throw new Error(report.problems[0]);
  const tally = tallyPreferences(bundle, chain);
  if (tally.systems.length !== 2 || tally.rows !== report.labels) throw new Error("Unexpected ballot");
  return { bundle, chain, report, tally };
}
type RecordSet = ReturnType<typeof evaluate>;
let cached: RecordSet | undefined;
const recorded = () => (cached ??= evaluate(snapshot.bundle as AuditBundle, snapshot.chain as OnChain));

export function Replay() {
  const [data, setData] = useState<RecordSet | null>(null);
  const [source, setSource] = useState<"local" | "live" | "checking" | "unavailable" | "failed">("local");
  const [modified, setModified] = useState<ReturnType<typeof changeVote> | null>(null);
  useEffect(() => {
    try {
      setData(recorded());
    } catch {
      setSource("failed");
    }
  }, []);
  const refresh = async () => {
    setSource("checking");
    setModified(null);
    const signal = AbortSignal.timeout(15000);
    let pair: [AuditBundle, OnChain];
    try {
      pair = await Promise.all([
        fetch("/api/campaigns/7/audit.json", { signal }).then((r) => {
          if (!r.ok) throw new Error("Audit unavailable");
          return r.json();
        }),
        readOnChain(PINNED, 7, (url) => fetch(url, { signal })),
      ]);
    } catch {
      setSource("unavailable");
      return;
    }
    try {
      setData(evaluate(...pair));
      setSource("live");
    } catch {
      setData(null);
      setSource("failed");
    }
  };
  const checking = source === "checking";
  const failed = source === "failed";
  const original = data?.tally.systems ?? [];
  const rejected = modified && !modified.report.ok;
  return (
    <section className="replay" aria-label="Interactive verification demo">
      <div className="replay-top">
        <span>
          <Fingerprint size={19} /> Campaign #7
        </span>
        <span className={modified || failed ? "signal error" : "signal"} aria-live="polite">
          {checking ? (
            <>
              <LoaderCircle className="rotate" size={15} /> Checking
            </>
          ) : failed ? (
            <>
              <TriangleAlert size={15} /> Check failed
            </>
          ) : modified ? (
            <>
              <CircleAlert size={15} />
              {rejected ? "Edit detected" : "Unexpected result"}
            </>
          ) : data ? (
            <>
              <BadgeCheck size={16} /> {source === "live" ? "Verified live" : "Snapshot verified"}
            </>
          ) : (
            "Loading"
          )}
        </span>
      </div>
      <h2>Model preference</h2>
      <div className="replay-meta">
        {data ? data.report.labels + " signed votes · " + data.report.humans + " ME IDs · Scripted test" : "Meta Earth testnet"}
      </div>
      <div className="ballots" aria-live="polite">
        {original.map((s, i) => {
          const current = modified?.tally.systems.find((t) => t.id === s.id) ?? s;
          return (
            <div key={s.id} className={"ballot model-" + i}>
              <div>
                <span className="model-dot" />
                {s.id === "model-a" ? "Model A" : "Model B"}
                <span className="vote-count">
                  {modified && <del>{s.wins}</del>} {current.wins} votes
                </span>
                <strong>{+(current.win_rate * 100).toFixed(1)}%</strong>
              </div>
              <div className="track">
                <div style={{ width: current.win_rate * 100 + "%" }} />
              </div>
            </div>
          );
        })}
      </div>
      <div className={"replay-note" + (modified || failed ? " flag" : "")} role="status">
        {failed ? (
          <>
            <TriangleAlert /> Verification failed. No results shown.
          </>
        ) : modified ? (
          <>
            <CircleAlert />
            <div>
              {rejected ? (
                <>
                  <b>Invalid signature.</b> The edited copy ties. The signed result stays {original[0].wins}–{original[1].wins}.
                </>
              ) : (
                "Could not confirm the edit."
              )}
            </div>
          </>
        ) : (
          <>
            <ShieldCheck />
            <div>{data && <b>{data.report.checks.length} checks passed. </b>}Change a vote to test the proof.</div>
          </>
        )}
      </div>
      <div className="replay-controls">
        {modified ? (
          <button onClick={() => setModified(null)}>
            <RotateCcw />
            Restore original
          </button>
        ) : (
          <button disabled={!data || checking} onClick={() => data && setModified(changeVote(data.bundle, data.chain, original[0].id))}>
            <PencilLine />
            Change one vote
          </button>
        )}
        <button className="live-check" onClick={refresh} disabled={checking}>
          {checking ? "Verifying…" : "Verify live"}
          <ArrowUpRight />
        </button>
      </div>
      <div className="replay-source">
        <span>
          {source === "live"
            ? "Live · ME Hub testnet"
            : failed
              ? "Unverified"
              : source === "unavailable"
                ? "Live unavailable · previous result"
                : "Snapshot · " +
                  new Date(snapshot.blockTime).toLocaleDateString("en-GB", {
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                    timeZone: "UTC",
                  })}
        </span>
        <a href="#/benchmark/7">
          Explore votes <ArrowUpRight size={13} />
        </a>
      </div>
    </section>
  );
}

// A continuous family of curves, drawn once as SVG and scaled to the hero.
export function Wave() {
  return (
    <svg className="wave" viewBox="0 0 1500 610" preserveAspectRatio="none" aria-hidden>
      <defs>
        <linearGradient id="ocean">
          <stop stopColor="#7674ff" />
          <stop offset=".38" stopColor="#545aff" />
          <stop offset=".68" stopColor="#4ae6f2" />
          <stop offset="1" stopColor="#7764ff" />
        </linearGradient>
      </defs>
      <g fill="none" stroke="url(#ocean)" strokeWidth="1">
        {Array.from({ length: 56 }, (_, i) => (
          <path
            key={i}
            opacity={0.17 + i / 154}
            d={`M-20 ${435 + i * 4} C240 ${710 - i * 3.3} 385 ${455 + i * 5.1} 620 ${520 + i * 2.1} S940 ${-45 + i * 9.5} 1150 ${266 + i * 5.4} S1390 ${475 - i * 6} 1540 ${145 + i * 7}`}
          />
        ))}
      </g>
    </svg>
  );
}
