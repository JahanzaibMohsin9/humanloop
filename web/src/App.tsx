import { lazy, Suspense, createContext, useCallback, useContext, useEffect, useState } from "react";
import { short } from "./api";
import { lastAddress, rememberAddress } from "./session";
import { WalletError, connect, onAccountsChanged, waitForWallet } from "./wallet";
import { Home } from "./pages/Home";
import { Work, TaskPreview } from "./pages/Work";
import { NewCampaign } from "./pages/NewCampaign";
import { Manage } from "./pages/Manage";
import { Certificate } from "./pages/Certificate";
import { ArrowUpRight, Wallet, Layers3, Menu, X } from "lucide-react";
import { PINNED } from "./network";
const Review=lazy(()=>import("./pages/Review"));
const Benchmark=lazy(()=>import("./pages/Benchmark").then(m=>({default:m.Benchmark})));
const Mainnet=lazy(()=>import("./pages/Mainnet").then(m=>({default:m.Mainnet})));

/** ME's official pointer to the Meta Earth Wallet extension. */
export const WALLET_INSTALL = "https://chromewebstore.google.com/search/Meta%20Earth%20Wallet";
export const FAUCET = "https://www.mec.me/en-US/faucet";
declare const __COMMIT__: string;

// ── Hash router ────────────────────────────────────────────────────────────

export function useRoute(): string[] {
  const parse = () => location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  const [parts, setParts] = useState(parse);
  useEffect(() => {
    const on = () => {
      setParts(parse());
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return parts;
}

export const go = (path: string) => {
  location.hash = path;
};

// ── Wallet context ─────────────────────────────────────────────────────────

interface WalletState {
  address: string | null;
  installed: boolean | null;
  connecting: boolean;
  error: string | null;
  connect: () => Promise<string | null>;
  disconnect: () => void;
}

const WalletCtx = createContext<WalletState>(null as never);
export const useWallet = () => useContext(WalletCtx);

function useWalletState(): WalletState {
  const [address, setAddress] = useState<string | null>(lastAddress());
  const [installed, setInstalled] = useState<boolean | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    waitForWallet().then((ok) => {
      setInstalled(ok);
      if (ok) onAccountsChanged(() => {
        // The user switched accounts in the wallet: ask again.
        rememberAddress(null);
        setAddress(null);
      });
    });
  }, []);

  const doConnect = useCallback(async () => {
    setConnecting(true);
    setError(null);
    try {
      const a = await connect();
      setAddress(a);
      rememberAddress(a);
      return a;
    } catch (e) {
      setError(e instanceof WalletError ? e.message : String(e));
      return null;
    } finally {
      setConnecting(false);
    }
  }, []);

  return {
    address,
    installed,
    connecting,
    error,
    connect: doConnect,
    disconnect: () => {
      rememberAddress(null);
      setAddress(null);
    },
  };
}

// ── Shell ──────────────────────────────────────────────────────────────────

export function App() {
  const wallet = useWalletState();
  const route = useRoute();
  const [menu, setMenu] = useState(false);
  useEffect(() => setMenu(false), [route]);
  let page;
  if (route[0] === "c" && route[1] && route[2] === "manage") page = <Manage cid={Number(route[1])} />;
  else if (route[0] === "c" && route[1]) page = <Work cid={Number(route[1])} />;
  else if (route[0] === "preview") page = <><a href="#/">← Overview</a><h1>Try labeling</h1><TaskPreview cid={7} inf={{chain_id: PINNED.chainId, contract: PINNED.contract, operator: "", denom: "umec", lcd: PINNED.lcd}} expanded/><a className="button" href="#/campaigns">Browse campaigns <ArrowUpRight/></a></>;
  else if (["judge","lab","quality","evidence","submission","timeline","playground"].includes(route[0])) page=<Suspense fallback={<p role="status">Loading evidence…</p>}><Review key={route[0]} page={route[0]} params={route.slice(1)}/></Suspense>;
  else if (route[0] === "mainnet") page=<Suspense fallback={<p role="status">Loading ME Mainnet…</p>}><Mainnet/></Suspense>;
  else if (route[0] === "benchmark") page=<Suspense fallback={<p role="status">Loading benchmark…</p>}><Benchmark key={route[1]||7} cid={Number(route[1]||7)}/></Suspense>;
  else if (route[0] === "new") page = <NewCampaign />;
  else if (route[0] === "cert" && route[1]) page = <Certificate key={route[1]} cid={Number(route[1])} />;
  else page = <Home browse={route[0] === "campaigns"} />;

  return (
    <WalletCtx.Provider value={wallet}>
      <header className="top"><div className="shell">
        <a className="brand" href="#/">
          <img src="/loop.svg" alt="" width="39" height="34"/>HumanLoop
        </a>
        <button className="mobile-nav" aria-expanded={menu} aria-label="Navigation" onClick={() => setMenu(!menu)}>{menu ? <X/> : <Menu/>}</button>
        <nav className={menu ? "expanded" : ""} aria-label="Main" onClick={() => setMenu(false)}>
          <a href="#/" aria-current={!route[0] ? "page" : undefined}>Overview</a>
          <a href="#/judge" aria-current={route[0] === "judge" ? "page" : undefined}>Judge Mode</a>
          <a href="#/lab" aria-current={route[0] === "lab" ? "page" : undefined}>Training Lab</a>
          <a href="#/benchmark" aria-current={route[0] === "benchmark" ? "page" : undefined}>Benchmark</a>
          <a href="#/campaigns" aria-current={route[0] === "campaigns" ? "page" : undefined}><Layers3/> Campaigns</a>
          <a href="#/evidence" aria-current={["evidence","timeline"].includes(route[0]) ? "page" : undefined}>Evidence</a>
          <a href="#/playground" aria-current={route[0] === "playground" ? "page" : undefined}>Developers</a>
          <a href="#/mainnet" aria-current={route[0] === "mainnet" ? "page" : undefined}>Mainnet</a>
        </nav>
        <a className="net" href="#/mainnet" title="Live on ME Network Mainnet (me-chain) and Testnet">Mainnet + Testnet</a>
        <WalletButton />
      </div></header>
      <main className={!route.length ? "landing" : ""}>
        {wallet.error && <Notice kind="warn">{wallet.error}</Notice>}
        {page}
      </main>
      <footer className="foot">
        <div>Testnet ME IDs are simulated. Signatures tie votes to enrolled keys and cannot rule out AI assistance.</div>
        <div className="foot-meta">
          <span>
            Network <code>{PINNED.chainId}</code>
          </span>
          <span>
            Contract{" "}
            <a href={`${PINNED.lcd}/cosmwasm/wasm/v1/contract/${PINNED.contract}`} target="_blank" rel="noreferrer" title={PINNED.contract}>
              <code>{short(PINNED.contract, 8)}</code>
            </a>{" "}
            (no admin)
          </span>
          <a href="#/submission">HARBOR submission</a>
          <a href="#/timeline">Evidence timeline</a>
          <a href="#/playground">Developer Playground</a>
          <a href="#/new">New campaign</a>
          <span title="The commit this page was built from">
            Build <code>{__COMMIT__}</code>
          </span>
          <a href="https://github.com/JahanzaibMohsin9/humanloop" target="_blank" rel="noreferrer">
            Source
          </a>
        </div>
      </footer>
    </WalletCtx.Provider>
  );
}

function WalletButton() {
  const w = useWallet();
  if (w.address)
    return (
      <button className="ghost small" onClick={w.disconnect} title="Forget this wallet in HumanLoop">
        {short(w.address, 7)}
      </button>
    );
  return (
    <button className="small" onClick={w.connect} disabled={w.connecting}>
      <Wallet/>{w.connecting ? "Check wallet…" : "Connect wallet"}
    </button>
  );
}

// ── Small shared pieces ────────────────────────────────────────────────────

export function Notice({ kind = "info", children }: { kind?: "info" | "ok" | "bad" | "warn"; children: React.ReactNode }) {
  return <div className={`notice ${kind}`}>{children}</div>;
}

export function ErrorText({ error }: { error: unknown }) {
  if (!error) return null;
  return <Notice kind="bad">{error instanceof Error ? error.message : String(error)}</Notice>;
}

export function ConnectPrompt({ why }: { why: string }) {
  const w = useWallet();
  return (
    <div className="card">
      <h3>Connect your Meta Earth Wallet</h3>
      <p className="muted">{why}</p>
      {w.installed === false ? (
        <>
          <Notice kind="warn">
            The Meta Earth Wallet extension isn't in this browser. Install it, create or import a wallet, switch it to <b>testnet</b>, then
            reload this page.
          </Notice>
          <div className="row gap wrap">
            <a className="button" href={WALLET_INSTALL} target="_blank" rel="noreferrer">
              Install Meta Earth Wallet
            </a>
            <a className="button ghost" href={FAUCET} target="_blank" rel="noreferrer">
              Get a testnet ME ID and MEC
            </a>
          </div>
        </>
      ) : (
        <button onClick={w.connect} disabled={w.connecting}>
          {w.connecting ? "Check the wallet for a popup…" : "Connect Meta Earth Wallet"}
        </button>
      )}
      {w.error && <Notice kind="bad">{w.error}</Notice>}
    </div>
  );
}
