import { useEffect, useState } from "react";
import { useWallet } from "./wallet";
import { aevum } from "./config";
import { tokenBalance, tusd } from "./chain";

/// Always-visible wallet status: connect, switch network, or who you are and what you hold.
export function WalletChip() {
  const w = useWallet();
  const [bal, setBal] = useState<bigint | null>(null);
  const onNet = !!w.account && w.chainId === aevum.id;
  useEffect(() => {
    if (!w.account || !onNet) { setBal(null); return; }
    let live = true;
    const read = () => tokenBalance(w.account!).then((b) => live && setBal(b)).catch(() => {});
    void read();
    const t = setInterval(read, 15000);
    return () => { live = false; clearInterval(t); };
  }, [w.account, onNet]);

  if (!w.hasWallet) return <a className="wchip off" href="#/start">Get a wallet</a>;
  if (!w.account) return <button className="wchip btnlike" onClick={w.connect} disabled={w.connecting}>{w.connecting ? "Check your wallet..." : "Connect wallet"}</button>;
  if (!onNet) return <button className="wchip warn" onClick={w.switchNetwork} disabled={w.switching}>{w.switching ? "Check your wallet..." : "Wrong network. Switch to Aevum"}</button>;
  return (
    <span className="wchip on" title={w.account}>
      <i aria-hidden="true" />
      <span className="mono">{w.account.slice(0, 6)}...{w.account.slice(-4)}</span>
      <span className="bal mono">{bal === null ? "..." : `${tusd(bal)} tUSD8`}</span>
    </span>
  );
}
