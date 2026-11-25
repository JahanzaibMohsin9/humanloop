// The Meta Earth Wallet extension injects `window.meWallet` (v3.5.10). Every
// argument is a JSON string whose field values are strings. It signs and
// broadcasts transactions; it has no message signing. Other extensions
// (e.g. HOT Wallet) can take over window.keplr / window.ethereum, so we only
// ever call window.meWallet.

interface MeWallet {
  connect(params: string): Promise<{ status: string; addressList?: unknown[]; code?: string; message?: string }>;
  getAccount(params: string): Promise<{ addressList?: unknown[] }>;
  requestTransaction(params: string): Promise<{ txHash?: string; status?: string; code?: string; message?: string }>;
  on?(event: "accountsChanged", fn: (list: unknown) => void): void;
}

declare global {
  interface Window {
    meWallet?: MeWallet;
  }
}

export class WalletError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

const FRIENDLY: Record<string, string> = {
  TX_USER_REJECTED: "You rejected the transaction in the wallet.",
  TX_POPUP_CLOSED: "The wallet window was closed before you approved.",
  AUTH_USER_REJECTED: "You declined the connection in the wallet.",
  TX_GAS_ESTIMATE_FAILED:
    "The wallet's fee estimate failed. Usually the contract refused the transaction (for example: no ME ID, or not enough MEC for the fee).",
  TX_SUBMIT_FAILED: "The transaction could not be submitted. Check your MEC balance and try again.",
};

export const hasWallet = () => typeof window !== "undefined" && !!window.meWallet;

/** Waits briefly for the extension to inject itself. */
export async function waitForWallet(ms = 1500): Promise<boolean> {
  const start = Date.now();
  while (!hasWallet() && Date.now() - start < ms) await new Promise((r) => setTimeout(r, 100));
  return hasWallet();
}

function pickAddress(list: unknown[] | undefined): string | null {
  if (!Array.isArray(list) || !list.length) return null;
  const items = list as Array<string | { address: string; isActive?: boolean }>;
  const active = items.find((a) => typeof a === "object" && a?.isActive) ?? items[0];
  return typeof active === "string" ? active : active?.address ?? null;
}

export async function connect(): Promise<string> {
  if (!(await waitForWallet())) throw new WalletError("NO_WALLET", "The Meta Earth Wallet extension was not found. Install it, unlock it and reload this page.");
  const res = await window.meWallet!.connect(JSON.stringify({ appName: "HumanLoop", icon: `${location.origin}/favicon.ico` }));
  if (res.status !== "success") throw new WalletError(res.code ?? "CONNECT_FAILED", FRIENDLY[res.code ?? ""] ?? res.message ?? "Could not connect the wallet.");
  let address = pickAddress(res.addressList);
  try {
    const acc = await window.meWallet!.getAccount(JSON.stringify({ address: address ?? "" }));
    address = pickAddress(acc.addressList) ?? address;
  } catch {
    /* getAccount is optional */
  }
  if (!address || !address.startsWith("me1")) throw new WalletError("NO_ADDRESS", "The wallet did not return an me1… address. Switch it to ME testnet.");
  return address;
}

export function onAccountsChanged(fn: () => void) {
  window.meWallet?.on?.("accountsChanged", fn);
}

type TxResult = { txHash?: string; status?: string; code?: string; message?: string };

const authExpired = (res: TxResult | undefined) =>
  !!res &&
  !/REJECT/i.test(res.code ?? "") &&
  (/^AUTH/i.test(res.code ?? "") || /authori[sz]ation|session expired|not (authori[sz]ed|connected)/i.test(res.message ?? ""));

/** requestTransaction, with a thrown error turned into a result. */
async function request(params: Record<string, string>): Promise<TxResult> {
  try {
    return (await window.meWallet!.requestTransaction(JSON.stringify(params))) ?? {};
  } catch (e) {
    const err = e as { code?: string; message?: string };
    return { code: err?.code, message: err?.message ?? String(e) };
  }
}

/** Signs and broadcasts one contract call. Returns the tx hash. */
export async function execute(
  sender: string,
  contract: string,
  msg: unknown,
  opts: { funds?: { denom: string; amount: string }[]; memo?: string } = {},
): Promise<string> {
  if (!hasWallet()) throw new WalletError("NO_WALLET", "The Meta Earth Wallet extension was not found.");
  const params: Record<string, string> = {
    transactionType: "ContractExecution",
    initiatingAddress: sender,
    contractAddress: contract,
    msg: JSON.stringify(msg),
    memo: opts.memo ?? "HumanLoop",
  };
  if (opts.funds?.length) params.funds = JSON.stringify(opts.funds);
  let res = await request(params);
  // The wallet's per-tab authorization expires (e.g. "Authorization session
  // expired for the current tab"). Re-authorize once and retry.
  if (!res?.txHash && authExpired(res)) {
    const again = await connect();
    if (again !== sender) throw new WalletError("ACCOUNT_CHANGED", `The wallet is now on ${again}, not ${sender}. Reload the page.`);
    res = await request(params);
  }
  if (!res?.txHash) {
    const code = res?.code ?? "TX_FAILED";
    throw new WalletError(code, FRIENDLY[code] ?? res?.message ?? "The transaction failed.");
  }
  return res.txHash.toUpperCase();
}
