import { useEffect, useState } from "react";
import { aevum } from "../config";
import { tokenBalance, tusd } from "../chain";
import { useWallet } from "../wallet";

type S = { title: string; done: boolean; body: React.ReactNode };

export function Start() {
  const w = useWallet();
  const [bal, setBal] = useState<bigint | null>(null);
  useEffect(() => { if (w.account) tokenBalance(w.account).then(setBal).catch(() => setBal(null)); }, [w.account]);
  const onNet = !!w.account && w.chainId === aevum.id;
  const funded = (bal ?? 0n) >= 1000n;
  const steps: S[] = [
    { title: "Get a wallet", done: w.hasWallet, body: w.hasWallet ? <p>Found a browser wallet.</p> : <p>You need a browser wallet such as MetaMask. Install one, then reload this page. Tach never sees your keys.</p> },
    { title: "Connect it", done: !!w.account, body: w.account ? <p className="mono small">Connected: {w.account.slice(0, 6)}...{w.account.slice(-4)}</p> : <div className="row-actions"><button className="btn primary go" disabled={!w.hasWallet} onClick={w.connect}>Connect wallet</button></div> },
    { title: "Switch to Aevum testnet", done: onNet, body: onNet ? <p>You are on Aevum testnet.</p> : <div className="row-actions"><button className="btn primary go" disabled={!w.account} onClick={w.switchNetwork}>Switch network</button></div> },
    { title: "Hold some tUSD8", done: funded, body: !w.account ? <p>Connect first and this will check your balance.</p> : bal === null ? <p>Checking your balance...</p> : funded ? <p>You hold {tusd(bal)} tUSD8. A call costs a tenth of a cent or less.</p> : <p>Your wallet holds {tusd(bal)} tUSD8. You need a little test tUSD8 to buy a call. Tach does not hand it out yet, so ask the team that gave you access to the testnet.</p> },
    { title: "Make your first call", done: false, body: <div className="row-actions"><a className={`btn primary go lg${funded && onNet ? "" : " dim"}`} href="#/listing/atlas">Open the Atlas call</a></div> },
  ];
  const next = steps.findIndex((x) => !x.done && x.title !== "Make your first call");
  return (
    <>
      <section className="page-head"><span className="eyebrow">Start here</span><h1>Your first call, in about three minutes.</h1>
        <p className="lede">Five steps. Each one turns green when it is done, so you always know what is left.</p></section>
      <section className="block" style={{ borderBottom: 0, paddingTop: 0 }}>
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
