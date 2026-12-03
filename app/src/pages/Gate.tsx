import type { ReactNode } from "react";
import type { WalletState } from "../wallet";
import { Note } from "../ui";
import { aevum } from "../config";

export function ConnectGate({ w, children }: { w: WalletState; children: ReactNode }) {
  if (!w.hasWallet) return <section className="block"><Note problem>No browser wallet found. Install a wallet such as MetaMask, then reload.</Note></section>;
  if (!w.account) return (
    <section className="block"><span className="label">Wallet</span>
      <div className="stack"><p>Connect a wallet to continue.</p><div className="row-actions"><button className="btn primary" onClick={w.connect}>Connect wallet</button></div>{w.error && <Note problem>{w.error}</Note>}</div>
    </section>
  );
  if (w.chainId !== aevum.id) return (
    <section className="block"><span className="label">Wallet</span>
      <div className="stack"><Note problem>Problem: your wallet is on chain {w.chainId}. Tach runs on Aevum testnet, chain {aevum.id}.</Note>
        <div className="row-actions"><button className="btn primary" onClick={w.switchNetwork}>Switch to Aevum testnet</button></div></div>
    </section>
  );
  return <>{w.error && <section className="block" style={{ padding: "16px 0" }}><Note problem>{w.error}</Note></section>}{children}</>;
}
