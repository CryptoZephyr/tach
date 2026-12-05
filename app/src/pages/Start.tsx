import { useEffect, useState } from "react";
import { aevum } from "../config";
import { claimFaucet, faucetInfo, tokenBalance, tusd } from "../chain";
import { useWallet } from "../wallet";

type S = { title: string; done: boolean; body: React.ReactNode };

export function Start() {
  const w = useWallet();
  const [bal, setBal] = useState<bigint | null>(null);
  useEffect(() => { if (w.account) tokenBalance(w.account).then(setBal).catch(() => setBal(null)); }, [w.account]);
  const [fx, setFx] = useState<{ enabled: boolean; unreachable?: boolean; amount?: bigint; claimsLeft?: number } | null>(null);
  const [claiming, setClaiming] = useState(false);
  const [fxMsg, setFxMsg] = useState<string | null>(null);
  const loadFaucet = () => { setFx(null); faucetInfo().then(setFx); };
  useEffect(loadFaucet, []);
  const claim = async () => {
    if (!w.account) return;
    setClaiming(true); setFxMsg(null);
    const r = await claimFaucet(w.account);
    if (!r.ok) setFxMsg(r.error);
    else { setFxMsg(`Sent ${tusd(r.amount)} tUSD8 to your wallet.`); setTimeout(() => tokenBalance(w.account!).then(setBal).catch(() => {}), 2500); }
    setClaiming(false);
  };
  const onNet = !!w.account && w.chainId === aevum.id;
  const funded = (bal ?? 0n) >= 1000n;
  const steps: S[] = [
    { title: "Get a wallet", done: w.hasWallet, body: w.hasWallet ? <p>Found a browser wallet.</p> : <p>You need a browser wallet such as MetaMask. Install one, then reload this page. Tach never sees your keys.</p> },
    { title: "Connect it", done: !!w.account, body: w.account ? <p className="mono small">Connected: {w.account.slice(0, 6)}...{w.account.slice(-4)}</p> : (w.hasWallet ? <div className="row-actions"><button className="btn primary go" onClick={w.connect} disabled={w.connecting}>{w.connecting ? "Check your wallet..." : "Connect wallet"}</button></div> : <p className="small">Waiting for step 1.</p>) },
    { title: "Switch to Aevum testnet", done: onNet, body: onNet ? <p>You are on Aevum testnet.</p> : (w.account ? <div className="row-actions"><button className="btn primary go" onClick={w.switchNetwork} disabled={w.switching}>{w.switching ? "Check your wallet..." : "Switch network"}</button></div> : <p className="small">Waiting for step 2.</p>) },
    { title: "Get some test tUSD8", done: funded, body: !w.account ? <p>Connect first and this will check your balance.</p> : bal === null ? <p>Checking your balance...</p> : funded ? <p>You hold {tusd(bal)} tUSD8. A call costs 0.001 to 0.005, so that is plenty.</p> : (
      <div className="stack">
        <p>Your wallet holds {tusd(bal)} tUSD8. A call costs 0.001 to 0.005 tUSD8 of test money, and it has no real value.</p>
        {fx === null ? <p className="small muted">Waking faucet... the test service sleeps when idle and can take up to a minute.</p>
          : fx.unreachable ? <div className="stack"><p>The faucet did not answer. It may still be waking up.</p><div className="row-actions"><button className="btn" onClick={loadFaucet}>Try again</button></div></div>
          : fx.enabled ? <div className="row-actions"><button className="btn primary go" disabled={claiming} onClick={claim}>{claiming ? "Sending..." : `Get ${tusd(fx.amount ?? 0n)} free tUSD8`}</button></div>
          : <p>The free tUSD8 button is not available right now. Ask the team that gave you access to the testnet.</p>}
        {fxMsg && <p className="small">{fxMsg}</p>}
      </div>) },
    { title: "Make your first call", done: false, body: <div className="row-actions"><a className={`btn primary go lg${funded && onNet ? "" : " dim"}`} href="#/listing/atlas">Open the Atlas call</a></div> },
  ];
  const next = steps.findIndex((x) => !x.done && x.title !== "Make your first call");
  return (
    <>
      <section className="page-head"><span className="eyebrow">Start here</span><h1>Your first call, in about three minutes.</h1>
        <p className="lede">Five steps. Each one turns green when it is done, so you always know what is left.</p></section>
      <section className="block" style={{ borderBottom: 0, paddingTop: 0 }}>
        {w.error && <p className="problem-note" role="alert">{w.error}</p>}
        <ol className="walk">
          {steps.map((x, i) => (
            <li key={x.title} className={x.done ? "done" : i === (next === -1 ? 4 : next) ? "now" : ""}>
              <span className="walk-n">{x.done ? "✓" : i + 1}</span>
              <div><h3>{x.title}</h3>{x.body}</div>
            </li>
          ))}
        </ol>
        <p className="small muted">Running AI agents instead of buying one call yourself? Go to <a href="#/app">My agents</a> to give them an allowance.</p>
      </section>
    </>
  );
}
