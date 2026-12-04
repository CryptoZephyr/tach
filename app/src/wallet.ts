import { createContext, createElement, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { createWalletClient, custom, type Address, type WalletClient } from "viem";
import { aevum } from "./config";
import { pub } from "./chain";

declare global { interface Window { ethereum?: any } }

export type WalletState = {
  account: Address | null; chainId: number | null; client: WalletClient | null; hasWallet: boolean;
  connect: () => Promise<void>; switchNetwork: () => Promise<void>;
  send: (fn: () => Promise<`0x${string}`>) => Promise<`0x${string}`>;
  error: string | null; connecting: boolean; switching: boolean;
};

function useWalletState(): WalletState {
  const [account, setAccount] = useState<Address | null>(null);
  const [chainId, setChainId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [switching, setSwitching] = useState(false);
  const eth = typeof window !== "undefined" ? window.ethereum : undefined;

  const sync = useCallback(async () => {
    if (!eth) return;
    const [accs, cid] = await Promise.all([eth.request({ method: "eth_accounts" }), eth.request({ method: "eth_chainId" })]);
    setAccount((accs[0] as Address) ?? null);
    setChainId(parseInt(cid, 16));
  }, [eth]);

  useEffect(() => {
    if (!eth) return;
    sync();
    const a = () => sync();
    eth.on?.("accountsChanged", a); eth.on?.("chainChanged", a);
    return () => { eth.removeListener?.("accountsChanged", a); eth.removeListener?.("chainChanged", a); };
  }, [eth, sync]);

  const plain = (e: any, fallback: string) => {
    const code = e?.code ?? e?.cause?.code;
    if (code === 4001 || /reject|denied|declin/i.test(e?.message ?? "")) return "You closed the wallet window. Nothing happened. Press the button to try again.";
    if (code === -32002) return "Your wallet already has a request open. Click the wallet icon in your browser toolbar to answer it.";
    return e?.shortMessage ?? e?.message ?? fallback;
  };

  const switchNetwork = useCallback(async () => {
    if (!eth) return;
    setError(null); setSwitching(true);
    const hex = "0x" + aevum.id.toString(16);
    try {
      try { await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: hex }] }); }
      catch (e: any) {
        if (e?.code === 4001) throw e;
        await eth.request({ method: "wallet_addEthereumChain", params: [{ chainId: hex, chainName: aevum.name, nativeCurrency: aevum.nativeCurrency, rpcUrls: aevum.rpcUrls.default.http, blockExplorerUrls: [aevum.blockExplorers.default.url] }] });
      }
      await sync();
    } catch (e: any) { setError(plain(e, "Could not switch network")); }
    finally { setSwitching(false); }
  }, [eth, sync]);

  // One press does the whole job: connect, then ask for the right network if the wallet is on another one.
  const connect = useCallback(async () => {
    setError(null);
    if (!eth) { setError("No wallet found. Install a browser wallet such as MetaMask, then reload this page."); return; }
    setConnecting(true);
    try {
      await eth.request({ method: "eth_requestAccounts" });
      await sync();
      const cid = parseInt(await eth.request({ method: "eth_chainId" }), 16);
      if (cid !== aevum.id) await switchNetwork();
    } catch (e: any) { setError(plain(e, "The wallet did not connect")); }
    finally { setConnecting(false); }
  }, [eth, sync, switchNetwork]);

  const client = eth && account ? createWalletClient({ account, chain: aevum, transport: custom(eth) }) : null;

  // Send a transaction and wait for the receipt. Errors become a plain message.
  const send = useCallback(async (fn: () => Promise<`0x${string}`>) => {
    setError(null);
    try {
      const hash = await fn();
      const rc = await pub.waitForTransactionReceipt({ hash, pollingInterval: 1000 });
      if (rc.status !== "success") throw new Error("Transaction reverted");
      return hash;
    } catch (e: any) { const m = e?.shortMessage ?? e?.message ?? "Transaction failed"; setError(m); throw e; }
  }, []);

  return { account, chainId, client, hasWallet: !!eth, connect, switchNetwork, send, error, connecting, switching };
}

const Ctx = createContext<WalletState | null>(null);
/// One wallet for the whole app, so the header, the Start page and every form agree.
export function WalletProvider({ children }: { children: ReactNode }) {
  return createElement(Ctx.Provider, { value: useWalletState() }, children);
}
export function useWallet(): WalletState {
  const w = useContext(Ctx);
  if (!w) throw new Error("useWallet needs WalletProvider");
  return w;
}
