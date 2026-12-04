import type { ReactNode } from "react";
import type { WalletState } from "../wallet";
import { Note } from "../ui";
import { aevum } from "../config";

export function ConnectGate({ w, children }: { w: WalletState; children: ReactNode }) {
  if (!w.hasWallet) return <section className="block"><div className="stack"><Note problem>You need a browser wallet for this page.</Note><p>A wallet holds your keys and signs what you approve. Install MetaMask or any wallet that works in your browser, add the Aevum testnet, then reload this page. You can still browse every call and its record without one.</p><div className="row-actions"><a className="btn" href="#/listings">Browse calls without a wallet</a></div></div></section>;
  if (!w.account) return (
    <section className="block"><span className="label">Wallet</span>
      <div className="stack"><p>Connect your wallet to continue. Tach never holds your keys.</p><div className="row-actions"><button className="btn primary" onClick={w.connect} disabled={w.connecting}>{w.connecting ? "Check your wallet..." : "Connect wallet"}</button></div>{w.error && <Note problem>{w.error}</Note>}</div>
    </section>
  );
  if (w.chainId !== aevum.id) return (
    <section className="block"><span className="label">Wallet</span>
      <div className="stack"><Note problem>Problem: your wallet is on chain {w.chainId}. Tach runs on Aevum testnet, chain {aevum.id}.</Note>
        <div className="row-actions"><button className="btn primary" onClick={w.switchNetwork} disabled={w.switching}>{w.switching ? "Check your wallet..." : "Switch to Aevum testnet"}</button></div>{w.error && <Note problem>{w.error}</Note>}</div>
    </section>
  );
  return <>{w.error && <section className="block" style={{ padding: "16px 0" }}><Note problem>{w.error}</Note></section>}{children}</>;
}
