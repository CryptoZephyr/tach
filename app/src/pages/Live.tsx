import { LISTINGS } from "../config";
import { useState } from "react";
import { verifyMessage } from "viem";
import { GATEWAY_WALLET } from "../config";
import { latestStamp, loadTickets, MLDSA_VERIFIER, verifyStampOnChain, type StampBatch, type TicketView } from "../chain";
import { CallRow, Ex, Note, useAsync } from "../ui";
import { LivePanel } from "../LivePanel";

export function Live() {
  const feed = useAsync(async () => {
    const parts = await Promise.all(LISTINGS.map((l) => loadTickets(l, { limit: 8, window: 6000 }).catch(() => null)));
    const failed = parts.some((p) => p === null || p.partial);
    const all = (parts.filter(Boolean) as TicketView[][]).flat().sort((a, b) => b.originBlock - a.originBlock).slice(0, 12);
    return { all, failed };
  }, []);
  return (
    <>
      <section className="page-head"><span className="eyebrow">What is happening</span><h1>Every call, as it settles.</h1>
        <p className="lede">Real calls bought on the testnet, newest first. Each one shows whether the seller made the deadline.</p></section>
      <section className="block" style={{ paddingTop: 0 }}><LivePanel id="live-page" /></section>
      <section className="block"><StampCheck /></section>
      <section className="block" style={{ borderBottom: 0 }}><span className="label">Latest calls</span>
        {feed.loading && !feed.data && <div className="skel" aria-busy="true"><div /><div /><div /></div>}
        {feed.error && <div className="stack"><Note problem>Could not load the calls: {feed.error}</Note><div className="row-actions"><button className="btn" onClick={feed.retry}>Try again</button></div></div>}
        {feed.data?.failed && <Note problem>Part of the record could not be read just now, so this list may be missing calls.</Note>}
        {feed.data && feed.data.all.length === 0 && !feed.data.failed && <Note>No calls in the last hour or so. The totals above cover the full history.</Note>}
        <div className="stack">{feed.data?.all.map((t) => <CallRow key={t.id} t={t} />)}</div>
      </section>
    </>
  );
}

type Verdict = { ecdsa: boolean | null; mldsa: boolean | null; error?: string };

/// Anyone can recheck a stamp without trusting the gateway. The ECDSA check runs in this browser. The ML-DSA check
/// is a read-only call to the verifier contract on Aevum, straight from this page. It costs no gas.
function StampCheck() {
  const stamp = useAsync<StampBatch | null>(latestStamp, []);
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [running, setRunning] = useState(false);
  const b = stamp.data;
  const run = async () => {
    if (!b?.signatures) return;
    setRunning(true); setVerdict(null);
    const out: Verdict = { ecdsa: null, mldsa: null };
    try { out.ecdsa = await verifyMessage({ address: GATEWAY_WALLET, message: { raw: b.root }, signature: b.signatures.ecdsa as `0x${string}` }); } catch { out.ecdsa = false; }
    try { out.mldsa = await verifyStampOnChain(b); } catch (e: any) { out.mldsa = null; out.error = "The verifier call did not finish. Try again in a moment."; }
    setVerdict(out); setRunning(false);
  };
  return (
    <>
      <span className="label">Check a stamp yourself</span>
      <div className="grid two">
        <div className="stack">
          <h3>Do not take the gateway's word for it</h3>
          <p>Every batch of requests and deliveries is stamped with two signatures. One is a normal wallet signature. The other is ML-DSA-65, a post-quantum scheme. Press the button and this page checks the newest stamp. The wallet signature is checked in your browser. The post-quantum one is checked by the ML-DSA verifier contract on Aevum, called straight from here.</p>
          <p className="small muted">The listing contracts only accept batch roots from the gateway wallet and check Merkle proofs when a ticket is collected. They do not check either signature on a root. This button runs both checks for you, the second one on chain, for any stamp you choose to look at.</p>
        </div>
        <div className="stack">
          {stamp.loading && <p className="warm small muted">Fetching the newest stamp. The gateway can take up to a minute to wake.</p>}
          {stamp.data === null && !stamp.loading && <Note>No post-quantum stamp is available just now.</Note>}
          {b && (
            <div className="plate">
              <dl className="kv mono"><dt>Batch root</dt><dd style={{ wordBreak: "break-all" }}>{b.root}</dd><dt>Anchored</dt><dd>block <Ex kind="block" id={b.block} /></dd><dt>Verifier</dt><dd><Ex kind="address" id={MLDSA_VERIFIER} /></dd></dl>
              <div className="row-actions"><button className="btn primary" onClick={run} disabled={running}>{running ? "Checking on chain..." : "Verify this stamp"}</button></div>
              {verdict && (
                <ul style={{ margin: 0 }}>
                  <li>Wallet signature: {verdict.ecdsa ? "valid, from the gateway wallet" : "did not verify"}</li>
                  <li>Post-quantum signature: {verdict.mldsa === null ? "not checked" : verdict.mldsa ? "valid, checked by the on-chain verifier" : "did not verify"}</li>
                </ul>
              )}
              {verdict?.error && <Note problem>{verdict.error}</Note>}
            </div>
          )}
        </div>
      </div>
    </>
  );
}
