import { useEffect, useMemo, useState } from "react";
import {
  answerDigest,
  answerHash,
  batchRoots,
  fromHex,
  newSessionKey,
  receiptHash,
  rowLeaf,
  signDigest,
  taskId,
  toBase64,
  toHex,
} from "@humanloop/proofs";
import mainnetDeploy from "../../../deployments/mainnet.json";
import mainnetRecords from "../../../demo/mainnet_run_records.json";
import pilotSpec from "../../../demo/mainnet-pilot/campaign-spec.json";
import { execute as walletExecute, connect as walletConnect, hasWallet } from "../wallet";

const MAINNET_LCD =
  typeof location !== "undefined" && location.protocol === "https:"
    ? "/mainnet-lcd"
    : "https://humanloop-me.vercel.app/mainnet-lcd";

const EXPLORER = "https://explorer.mec.me/en-US";
const HL = mainnetDeploy.humanloop;
const GATE = mainnetDeploy.release_gate;
const CID = 1;

async function querySmart<T>(contract: string, msg: unknown): Promise<T> {
  const b64 = btoa(JSON.stringify(msg));
  const res = await fetch(
    `${MAINNET_LCD}/cosmwasm/wasm/v1/contract/${contract}/smart/${encodeURIComponent(b64)}`,
  );
  if (!res.ok) throw new Error(`Mainnet query failed (${res.status})`);
  const body = await res.json();
  return body.data as T;
}

interface MainnetCampaign {
  id: number;
  title: string;
  requester: string;
  operator: string;
  arbiter: string;
  status: string;
  reward_per_task: string;
  max_tasks: number;
  min_kyc_level: number;
  terms_hash: string;
  n_enrollments: number;
  n_rounds: number;
  ledger: Record<string, string>;
  stats: Record<string, number>;
}

interface CanEnrollRes {
  ok: boolean;
  code: string;
  reason: string;
  did: string | null;
  kyc_level: number | null;
  min_kyc_level: number | null;
  enrollment_id: number | null;
}

interface SignedAnswer {
  task_id: string;
  prompt_id: string;
  is_gold: boolean;
  prompt: string;
  answer: { chosen_id: string; displayed_order: string[] };
  nonce: string;
  sig: string;
  answered_at: string;
  read_ms: number;
}

const allPrompts = [
  ...pilotSpec.items.map((it) => ({
    prompt_id: it.id,
    is_gold: false,
    prompt: it.prompt,
    responses: it.responses,
  })),
  ...pilotSpec.gold.map((g, i) => ({
    prompt_id: `gold_${i + 1}`,
    is_gold: true,
    prompt: g.prompt,
    responses: g.responses,
  })),
];

export function Mainnet() {
  const [campaign, setCampaign] = useState<MainnetCampaign | null>(null);
  const [config, setConfig] = useState<Record<string, unknown> | null>(null);
  const [release, setRelease] = useState<Record<string, unknown> | null>(null);
  const [cert, setCert] = useState<Record<string, unknown> | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);

  // Interactive Mainnet ME ID checker
  const [probeAddr, setProbeAddr] = useState("me12z5myjcm07w586ms8japxm7v05az3hu0jueq6m");
  const [probeRes, setProbeRes] = useState<CanEnrollRes | null>(null);
  const [probeBusy, setProbeBusy] = useState(false);

  // Interactive Mainnet Worker flow (for real KYC-2 ME Pass users)
  const [workerAddr, setWorkerAddr] = useState<string | null>(null);
  const [workerStatus, setWorkerStatus] = useState<CanEnrollRes | null>(null);
  const [sessionKey, setSessionKey] = useState<{ privateKey: Uint8Array; publicKey: Uint8Array } | null>(null);
  const [enrollTx, setEnrollTx] = useState<string | null>(null);
  const [enrollErr, setEnrollErr] = useState<string | null>(null);
  const [busyEnroll, setBusyEnroll] = useState(false);

  // Manual blinded rating state
  const [idx, setIdx] = useState(0);
  const [shownAt, setShownAt] = useState(() => Date.now());
  const [answers, setAnswers] = useState<SignedAnswer[]>([]);
  const [signedBundle, setSignedBundle] = useState<string | null>(null);

  const shuffledOrders = useMemo(
    () =>
      allPrompts.map((p) => {
        const flip = Math.random() < 0.5;
        return flip ? [p.responses[1], p.responses[0]] : [p.responses[0], p.responses[1]];
      }),
    [],
  );

  async function refreshMainnet() {
    setLoadErr(null);
    try {
      const [cfg, camp, rel, c] = await Promise.all([
        querySmart<Record<string, unknown>>(HL.address, { config: {} }),
        querySmart<MainnetCampaign>(HL.address, { campaign: { cid: CID } }),
        querySmart<Record<string, unknown> | null>(GATE.address, {
          release: { release_id: "me-assistant-mainnet-v1" },
        }),
        querySmart<Record<string, unknown> | null>(HL.address, { certificate: { cid: CID } }),
      ]);
      setConfig(cfg);
      setCampaign(camp);
      setRelease(rel);
      setCert(c);
    } catch (e) {
      setLoadErr(e instanceof Error ? e.message : String(e));
    }
  }

  useEffect(() => {
    refreshMainnet();
  }, []);

  async function runProbe(addr: string) {
    setProbeAddr(addr);
    setProbeBusy(true);
    try {
      const r = await querySmart<CanEnrollRes>(HL.address, {
        can_enroll: { cid: CID, address: addr.trim() },
      });
      setProbeRes(r);
    } catch (e) {
      setProbeRes({
        ok: false,
        code: "query_error",
        reason: e instanceof Error ? e.message : String(e),
        did: null,
        kyc_level: null,
        min_kyc_level: 2,
        enrollment_id: null,
      });
    } finally {
      setProbeBusy(false);
    }
  }

  async function connectMainnetWorker() {
    setEnrollErr(null);
    try {
      const addr = await walletConnect();
      setWorkerAddr(addr);
      const st = await querySmart<CanEnrollRes>(HL.address, {
        can_enroll: { cid: CID, address: addr },
      });
      setWorkerStatus(st);
      if (!sessionKey) {
        const storageKey = `hl_mainnet_sk_${CID}_${addr}`;
        const saved = localStorage.getItem(storageKey);
        if (saved) {
          const parsed = JSON.parse(saved);
          setSessionKey({
            privateKey: fromHex(parsed.priv),
            publicKey: fromHex(parsed.pub),
          });
        } else {
          const sk = newSessionKey();
          localStorage.setItem(
            storageKey,
            JSON.stringify({ priv: toHex(sk.privateKey), pub: toHex(sk.publicKey) }),
          );
          setSessionKey(sk);
        }
      }
    } catch (e) {
      setEnrollErr(e instanceof Error ? e.message : String(e));
    }
  }

  async function enrollOnMainnet() {
    if (!workerAddr || !sessionKey || !campaign) return;
    setBusyEnroll(true);
    setEnrollErr(null);
    try {
      const tx = await walletExecute(
        workerAddr,
        HL.address,
        {
          enroll: {
            cid: CID,
            session_pubkey: toBase64(sessionKey.publicKey),
            terms_hash: campaign.terms_hash,
          },
        },
        { memo: "HumanLoop Mainnet Enroll (KYC Level 2)" },
      );
      setEnrollTx(tx);
      // Poll until the enrollment lands in a block and enrollment_id appears
      for (let attempt = 0; attempt < 15; attempt++) {
        await new Promise((r) => setTimeout(r, 2000));
        const st = await querySmart<CanEnrollRes>(HL.address, {
          can_enroll: { cid: CID, address: workerAddr },
        });
        if (st.enrollment_id) {
          setWorkerStatus(st);
          await refreshMainnet();
          break;
        }
      }
    } catch (e) {
      setEnrollErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyEnroll(false);
    }
  }

  function recordChoice(chosenId: string) {
    if (!sessionKey || !workerStatus?.enrollment_id) return;
    const item = allPrompts[idx];
    const ordered = shuffledOrders[idx];
    const tId = taskId({ prompt: item.prompt, responses: item.responses });
    const answer = {
      chosen_id: chosenId,
      displayed_order: ordered.map((r) => r.id),
    };
    const nonce = `mn-${CID}-${workerStatus.enrollment_id}-${idx}-${Date.now()}`;
    const digest = answerDigest(
      { chainId: "me-chain", contract: HL.address },
      {
        cid: CID,
        enrollmentId: workerStatus.enrollment_id,
        taskId: tId,
        answerHash: answerHash(answer),
        nonce,
      },
    );
    const sig = toBase64(signDigest(sessionKey.privateKey, digest));
    const nextAnswers: SignedAnswer[] = [
      ...answers,
      {
        task_id: toHex(tId),
        prompt_id: item.prompt_id,
        is_gold: item.is_gold,
        prompt: item.prompt,
        answer,
        nonce,
        sig,
        answered_at: new Date().toISOString(),
        read_ms: Math.max(100, Date.now() - shownAt),
      },
    ];
    setAnswers(nextAnswers);
    setIdx(idx + 1);
    setShownAt(Date.now());

    if (nextAnswers.length === allPrompts.length) {
      // Seal signed Merkle batch & worker receipt directly in the browser!
      const ctx = { chainId: "me-chain", contract: HL.address };
      const roots = batchRoots(
        nextAnswers.map((a) => ({
          taskId: fromHex(a.task_id),
          leaf: rowLeaf({
            cid: CID,
            taskId: fromHex(a.task_id),
            answerHash: answerHash(a.answer),
            sessionPubkey: sessionKey.publicKey,
            sig: Uint8Array.from(atob(a.sig), (c) => c.charCodeAt(0)),
          }),
          accepted: true,
          gold: a.is_gold,
        })),
      );
      const rSig = signDigest(
        sessionKey.privateKey,
        receiptHash(ctx, {
          cid: CID,
          enrollmentId: workerStatus.enrollment_id,
          batchSeq: 1,
          batchRoot: roots.batchRoot,
          submittedCount: roots.submittedCount,
        }),
      );
      const payload = {
        network: "me-chain",
        contract: HL.address,
        cid: CID,
        worker_address: workerAddr,
        worker_did: workerStatus.did,
        enrollment_id: workerStatus.enrollment_id,
        session_pubkey: toBase64(sessionKey.publicKey),
        enroll_tx: enrollTx,
        batch_seq: 1,
        batch_root: toHex(roots.batchRoot),
        accepted_subtree: toHex(roots.acceptedSubtree),
        submitted_count: roots.submittedCount,
        accepted_count: roots.acceptedCount,
        gold_count: roots.goldCount,
        receipt_sig: toBase64(rSig),
        rows: nextAnswers,
      };
      setSignedBundle(JSON.stringify(payload, null, 2));
    }
  }

  function downloadSubmission() {
    if (!signedBundle) return;
    const blob = new Blob([signedBundle], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `mainnet-cid${CID}-e${workerStatus?.enrollment_id ?? "x"}.json`;
    a.click();
  }

  const distinctRoles = config
    ? new Set([
        String(config.config_owner),
        String(config.default_operator),
        String(config.fee_collector),
        ...((config.arbiters as string[]) ?? []),
      ]).size
    : HL.distinct_roles;

  return (
    <section className="page">
      <div className="row between wrap gap">
        <div>
          <span className="pill ok">LIVE ON ME NETWORK MAINNET · me-chain</span>
          <h1>HumanLoop on ME Mainnet</h1>
          <p className="muted">
            Two immutable CosmWasm contracts (<code>admin: null</code>, byte-for-byte reproducible Rust 1.81 Docker builds,{" "}
            <b>{distinctRoles} distinct protocol role addresses</b>) reading real Level-2 KYC ME IDs directly from{" "}
            <code>/metaearth.did.Query/Did</code>.
          </p>
        </div>
        <button className="ghost small" onClick={refreshMainnet}>
          Refresh live chain
        </button>
      </div>

      {loadErr && <div className="notice bad">Mainnet node query error: {loadErr}</div>}

      <div className="grid2 gap">
        <div className="card">
          <h3>humanloop (code {HL.code_id})</h3>
          <p className="mono small">
            <a href={`${EXPLORER}/accountDetails/${HL.address}`} target="_blank" rel="noreferrer">
              {HL.address}
            </a>
          </p>
          <ul className="small">
            <li>
              Wasm admin: <b>none (immutable)</b>
            </li>
            <li>
              Reproducible SHA-256: <code>{HL.checksum.slice(0, 16)}…</code>
            </li>
            <li>
              Role separation: <b>{distinctRoles} distinct addresses</b> (config owner, operator, arbiter, fee collector)
            </li>
            <li>
              Campaign #{CID}:{" "}
              <b>
                {campaign ? `${campaign.status} · ${campaign.n_enrollments} enrolled · ${campaign.max_tasks} max tasks` : "loading…"}
              </b>
            </li>
          </ul>
        </div>

        <div className="card">
          <h3>humanloop-release-gate (code {GATE.code_id})</h3>
          <p className="mono small">
            <a href={`${EXPLORER}/accountDetails/${GATE.address}`} target="_blank" rel="noreferrer">
              {GATE.address}
            </a>
          </p>
          <ul className="small">
            <li>
              Wasm admin: <b>none (immutable)</b>
            </li>
            <li>
              Reproducible SHA-256: <code>{GATE.checksum.slice(0, 16)}…</code>
            </li>
            <li>
              Cross-contract target: <code>{HL.address.slice(0, 14)}…</code>
            </li>
            <li>
              Model policy <code>me-assistant-mainnet-v1</code>:{" "}
              <b>{release ? `${String(release.status)} (min 3 KYC-2 humans, 40+ labels)` : "loading…"}</b>
            </li>
          </ul>
        </div>
      </div>

      {cert && (
        <div className="card">
          <h3>Live Mainnet Certificate #{CID}</h3>
          <pre className="small">{JSON.stringify(cert, null, 2)}</pre>
        </div>
      )}

      <div className="card">
        <h3>Live Mainnet ME ID Gate Probe (no wallet needed)</h3>
        <p className="muted small">
          Queries <code>can_enroll</code> directly against <code>humanloop</code> on ME Mainnet (<code>me-chain</code>), which invokes{" "}
          <code>/metaearth.did.Query/Did</code> inside CosmWasm.
        </p>
        <div className="row gap wrap">
          <input
            value={probeAddr}
            onChange={(e) => setProbeAddr(e.target.value)}
            style={{ flex: 1, minWidth: 280 }}
            placeholder="me1..."
          />
          <button onClick={() => runProbe(probeAddr)} disabled={probeBusy}>
            {probeBusy ? "Querying me-chain…" : "Query live contract"}
          </button>
          <button
            className="ghost small"
            onClick={() => runProbe("me12z5myjcm07w586ms8japxm7v05az3hu0jueq6m")}
          >
            Real KYC-2 ME Pass
          </button>
          <button
            className="ghost small"
            onClick={() => runProbe("me1x6r3ekrd2800d8ajmq9xnk0ww73ta3vn23j4yv")}
          >
            Unverified wallet
          </button>
        </div>
        {probeRes && (
          <div className={`notice ${probeRes.ok ? "ok" : "warn"}`} style={{ marginTop: 12 }}>
            <b>{probeRes.ok ? "ELIGIBLE ON MAINNET" : `REFUSED (${probeRes.code})`}</b>{" "}
            {probeRes.did && (
              <>
                · Real ME ID <code>{probeRes.did}</code> · KYC Level <b>{probeRes.kyc_level}</b>
              </>
            )}
            {probeRes.reason && <> · {probeRes.reason}</>}
            {probeRes.enrollment_id && <> · Enrolled as seat #{probeRes.enrollment_id}</>}
          </div>
        )}
      </div>

      <div className="card">
        <h3>Verified Human Evaluation Console (ME Mainnet · Campaign #{CID})</h3>
        <p className="muted small">
          For verified ME Pass Level-2 holders (switch Meta Earth Wallet to <b>Mainnet</b>). One wallet signature enrolls your ME ID and
          registers a local secp256k1 session key; all 20 blinded prompts + 3 quality checks are then signed in-browser with zero popups.
        </p>
        {!workerAddr ? (
          <div className="row gap wrap">
            <button onClick={connectMainnetWorker} disabled={!hasWallet()}>
              {hasWallet() ? "Connect Meta Earth Wallet (Mainnet)" : "Meta Earth Wallet extension not detected"}
            </button>
          </div>
        ) : (
          <div>
            <p className="small">
              Connected: <code>{workerAddr}</code>{" "}
              {workerStatus && (
                <b>
                  · {workerStatus.ok ? `Eligible (ME ID ${workerStatus.did}, KYC ${workerStatus.kyc_level})` : `${workerStatus.code}: ${workerStatus.reason}`}
                  {workerStatus.enrollment_id ? ` · Seat #${workerStatus.enrollment_id}` : ""}
                </b>
              )}
            </p>
            {workerStatus?.ok && !workerStatus.enrollment_id && (
              <button onClick={enrollOnMainnet} disabled={busyEnroll}>
                {busyEnroll ? "Approve in Meta Earth Wallet…" : "Enroll on ME Mainnet (0.0001 MEC gas)"}
              </button>
            )}
            {workerStatus?.enrollment_id && (
              <div style={{ marginTop: 12 }}>
                {signedBundle ? (
                  <div className="notice ok">
                    <b>All {allPrompts.length} Mainnet preferences signed & Merkle receipt sealed!</b>
                    <div className="row gap wrap" style={{ marginTop: 8 }}>
                      <button onClick={downloadSubmission}>Download signed Mainnet batch JSON</button>
                      <button className="ghost small" onClick={enrollOnMainnet} disabled={busyEnroll}>
                        Test duplicate-seat refusal on chain
                      </button>
                    </div>
                  </div>
                ) : (
                  <div>
                    <p className="small muted">
                      Task <b>{idx + 1}</b> of {allPrompts.length} (blinded randomized order)
                    </p>
                    <p>
                      <b>{allPrompts[idx].prompt}</b>
                    </p>
                    <div className="grid2 gap">
                      {shuffledOrders[idx].map((resp, i) => (
                        <div className="card" key={resp.id}>
                          <h4>Reply {i === 0 ? "Left" : "Right"}</h4>
                          <pre style={{ whiteSpace: "pre-wrap", fontFamily: "inherit" }}>{resp.text}</pre>
                          <button onClick={() => recordChoice(resp.id)}>Choose {i === 0 ? "Left" : "Right"}</button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
            {enrollTx && (
              <div className="notice ok" style={{ marginTop: 8 }}>
                Enrollment tx broadcast:{" "}
                <a href={`${EXPLORER}/transactions/${enrollTx}`} target="_blank" rel="noreferrer">
                  <code>{enrollTx}</code>
                </a>
              </div>
            )}
            {enrollErr && <div className="notice bad" style={{ marginTop: 8 }}>{enrollErr}</div>}
          </div>
        )}
      </div>

      <div className="card">
        <h3>Verified Mainnet Transactions ({mainnetRecords.records.length})</h3>
        <p className="muted small">
          Re-check all contracts, reproducible hashes, and transactions with <code>node scripts/verify-chain.mjs</code>.
        </p>
        <div style={{ overflowX: "auto" }}>
          <table className="small" style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr>
                <th style={{ textAlign: "left", padding: "6px 8px" }}>Step</th>
                <th style={{ textAlign: "left", padding: "6px 8px" }}>Result</th>
                <th style={{ textAlign: "left", padding: "6px 8px" }}>Height</th>
                <th style={{ textAlign: "left", padding: "6px 8px" }}>Explorer</th>
              </tr>
            </thead>
            <tbody>
              {mainnetRecords.records.map((r) => (
                <tr key={r.tx_hash} style={{ borderTop: "1px solid var(--line, #e5e7eb)" }}>
                  <td style={{ padding: "6px 8px" }}>{r.step}</td>
                  <td style={{ padding: "6px 8px" }}>{r.ok ? "OK (0)" : "Refused (expected)"}</td>
                  <td style={{ padding: "6px 8px" }}>{r.height}</td>
                  <td style={{ padding: "6px 8px" }}>
                    <a href={`${EXPLORER}/transactions/${r.tx_hash}`} target="_blank" rel="noreferrer">
                      <code>{r.tx_hash.slice(0, 12)}…</code>
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
