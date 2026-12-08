import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { short } from "./api";
import { lastAddress, rememberAddress } from "./session";
import { WalletError, connect, onAccountsChanged, waitForWallet } from "./wallet";
import { Home } from "./pages/Home";
import { Work } from "./pages/Work";
import { NewCampaign } from "./pages/NewCampaign";
import { Manage } from "./pages/Manage";
import { Certificate } from "./pages/Certificate";
import { PINNED } from "./network";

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
  let page;
  if (route[0] === "c" && route[1] && route[2] === "manage") page = <Manage cid={Number(route[1])} />;
  else if (route[0] === "c" && route[1]) page = <Work cid={Number(route[1])} />;
  else if (route[0] === "new") page = <NewCampaign />;
  else if (route[0] === "cert" && route[1]) page = <Certificate cid={Number(route[1])} />;
  else page = <Home />;

  return (
    <WalletCtx.Provider value={wallet}>
      <header className="top">
        <a className="brand" href="#/">
          <span className="logo" aria-hidden />
          HumanLoop
          <span className="net">testnet</span>
        </a>
        <nav>
          <a href="#/">Campaigns</a>
          <a href="#/new">New campaign</a>
        </nav>
        <WalletButton />
      </header>
      <main>{page}</main>
      <footer className="foot">
        <div>Every row is signed by a verified unique human (ME ID) and paid by an on-chain contract on Meta Earth.</div>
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
      {w.connecting ? "Check the wallet…" : "Connect wallet"}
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
