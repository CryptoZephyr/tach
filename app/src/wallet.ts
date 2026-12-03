import { useCallback, useEffect, useState } from "react";
import { createWalletClient, custom, type Address, type WalletClient } from "viem";
import { aevum } from "./config";
import { pub } from "./chain";

declare global { interface Window { ethereum?: any } }

export type WalletState = {
  account: Address | null; chainId: number | null; client: WalletClient | null; hasWallet: boolean;
  connect: () => Promise<void>; switchNetwork: () => Promise<void>;
  send: (fn: () => Promise<`0x${string}`>) => Promise<`0x${string}`>;
  error: string | null;
};

export function useWallet(): WalletState {
  const [account, setAccount] = useState<Address | null>(null);
  const [chainId, setChainId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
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

  const connect = useCallback(async () => {
    setError(null);
    if (!eth) { setError("No wallet found. Install a browser wallet such as MetaMask."); return; }
    try { await eth.request({ method: "eth_requestAccounts" }); await sync(); } catch (e: any) { setError(e?.shortMessage ?? e?.message ?? "Wallet refused"); }
  }, [eth, sync]);

  const switchNetwork = useCallback(async () => {
    if (!eth) return;
    const hex = "0x" + aevum.id.toString(16);
    try { await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: hex }] }); }
    catch {
      await eth.request({ method: "wallet_addEthereumChain", params: [{ chainId: hex, chainName: aevum.name, nativeCurrency: aevum.nativeCurrency, rpcUrls: aevum.rpcUrls.default.http, blockExplorerUrls: [aevum.blockExplorers.default.url] }] });
    }
    await sync();
  }, [eth, sync]);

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

  return { account, chainId, client, hasWallet: !!eth, connect, switchNetwork, send, error };
}
