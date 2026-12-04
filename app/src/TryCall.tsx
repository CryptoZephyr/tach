import { useEffect, useRef, useState } from "react";
import type { Hex } from "viem";
import { useWallet } from "./wallet";
import { GATEWAY, aevum, type ListingMeta } from "./config";
import { gatewayDelivered, listingReady, guaranteeAbi, pub, ticketState, tokenBalance, blocksToSeconds, tusd, short, type Terms } from "./chain";
import { Ex, Note, Status } from "./ui";
import { Ruler } from "./Ruler";

type Phase = "idle" | "quoting" | "signing" | "waiting" | "answered" | "refund" | "error";
type Result = { ticketId: Hex; answer?: unknown; deliveryBlock?: number; withinPromise?: boolean; reason?: string; price: bigint; compensation: bigint; deliveredAt?: number | null };

const HINT: Record<string, { label: string; placeholder: string; multiline?: boolean; sample: string }> = {
  atlas: { label: "Transaction hash", placeholder: "0x...", sample: "0x3aa1786b7d0ca5882918732d466495564e898fd2a9d9d59c9b3a98ac51bfbd77" },
  lumen: { label: "Your prompt", placeholder: "Ask a short question", multiline: true, sample: "In one sentence, what is an escrow?" },
  fx: { label: "Currency pair", placeholder: "USD/EUR", sample: "USD/EUR" },
};
type Receipt = { listing: string; address: string; ticketId: string; at: number; outcome: "answered" | "refund" };
const RKEY = "tach.receipts";
const readReceipts = (): Receipt[] => { try { return JSON.parse(localStorage.getItem(RKEY) ?? "[]"); } catch { return []; } };
const saveReceipt = (r: Receipt) => { try { localStorage.setItem(RKEY, JSON.stringify([r, ...readReceipts()].slice(0, 20))); } catch { /* storage blocked, the call itself is on chain */ } };

function Receipts({ meta }: { meta: ListingMeta }) {
  const mine = readReceipts().filter((r) => r.listing === meta.id).slice(0, 5);
  const [states, setStates] = useState<Record<string, string>>({});
  useEffect(() => { mine.forEach((r) => ticketState(meta.address, r.ticketId as Hex).then((st) => setStates((x) => ({ ...x, [r.ticketId]: st }))).catch(() => {})); }, [meta.id]);
  if (!mine.length) return null;
  return (
    <div className="receipts" style={{ marginTop: 24 }}>
      <h3>Your calls on this listing</h3>
      <p className="small muted">Saved in this browser only. The tickets themselves live on the chain.</p>
      <ul>{mine.map((r) => <li key={r.ticketId} className="mono small">ticket <a href={`${GATEWAY}/proof/${r.ticketId}`} target="_blank" rel="noreferrer">{short(r.ticketId, 8, 4)}</a> / {r.outcome === "answered" ? "answered" : "missed its promise"} / {states[r.ticketId] ?? "checking"} / {new Date(r.at).toLocaleString()}</li>)}</ul>
    </div>
  );
}
const fieldFor = (id: string) => (id === "atlas" ? "txHash" : id === "lumen" ? "prompt" : "pair");

export function TryCall({ meta, terms }: { meta: ListingMeta; terms: Terms }) {
  const w = useWallet();
  const [value, setValue] = useState(HINT[meta.id]?.sample ?? "");
  const [phase, setPhase] = useState<Phase>("idle");
  const [res, setRes] = useState<Result | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [bal, setBal] = useState<bigint | null>(null);
  const [ready, setReady] = useState<boolean | null>(null);
  const [settled, setSettled] = useState<"open" | "collected" | "refunded">("open");
  const poll = useRef<ReturnType<typeof setInterval>>();
  const hint = HINT[meta.id];
  const onChain = w.account && w.chainId === aevum.id;

  useEffect(() => { setValue(hint?.sample ?? ""); setPhase("idle"); setRes(null); }, [meta.id]);
  useEffect(() => { let live = true; setReady(null); const t = () => listingReady(meta.id).then((ok) => live && setReady(ok)); t(); const i = setInterval(t, 4000); return () => { live = false; clearInterval(i); }; }, [meta.id]);
  useEffect(() => { if (onChain) tokenBalance(w.account!).then(setBal).catch(() => {}); }, [onChain, w.account, phase]);
  useEffect(() => () => clearInterval(poll.current), []);

  const follow = (listing: `0x${string}`, id: Hex) => {
    clearInterval(poll.current);
    const started = Date.now();
    poll.current = setInterval(async () => {
      const s = await ticketState(listing, id).catch(() => "open" as const);
      setSettled(s);
      if (s !== "open" || Date.now() - started > 8 * 60_000) clearInterval(poll.current);
    }, 3000);
  };

  const go = async () => {
    setMsg(null); setRes(null); setSettled("open");
    try {
      setPhase("quoting");
      const qr = await fetch(`${GATEWAY}/quote`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ listing: meta.id, agent: w.account, input: { [fieldFor(meta.id)]: value.trim() } }) });
      const q = await qr.json();
      if (!qr.ok) throw new Error(q.error ?? `The gateway refused the request (${qr.status}). You were not charged.`);
      setPhase("signing");
      const td = q.typedData;
      const signature = await w.client!.signTypedData({
        account: w.account!, domain: td.domain, types: td.types, primaryType: td.primaryType,
        message: { ...td.message, value: BigInt(td.message.value), validAfter: 0n, validBefore: BigInt(td.message.validBefore) },
      });
      setPhase("waiting");
      const price = BigInt(q.price), compensation = (price * BigInt(q.compensationBps)) / 10_000n;
      const cr = await fetch(`${GATEWAY}/call`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ticketId: q.ticketId, signature }) });
      const c = await cr.json();
      follow(meta.address, q.ticketId);
      if (cr.ok) {
        const gw = await gatewayDelivered(meta.id);
        const mine = gw.find((t) => t.ticketId.toLowerCase() === String(q.ticketId).toLowerCase());
        setRes({ ticketId: q.ticketId, answer: c.response, deliveryBlock: c.deliveryBlock, withinPromise: c.withinPromise, price, compensation, deliveredAt: mine ? mine.deliveryBlock - mine.requestBlock : null });
        setPhase("answered");
        saveReceipt({ listing: meta.id, address: meta.address, ticketId: String(q.ticketId), at: Date.now(), outcome: "answered" });
      } else {
        setRes({ ticketId: q.ticketId, reason: c.error ?? `The gateway returned ${cr.status}`, price, compensation });
        setPhase("refund");
        saveReceipt({ listing: meta.id, address: meta.address, ticketId: String(q.ticketId), at: Date.now(), outcome: "refund" });
      }
    } catch (e: any) {
      const m = e?.shortMessage ?? e?.message ?? "Something went wrong";
      setMsg(/rejected|denied/i.test(m) ? "You declined the signature. Nothing was charged." : m);
      setPhase("error");
    }
  };

  const busy = phase === "quoting" || phase === "signing" || phase === "waiting";
  const low = bal !== null && bal < terms.price;

  return (
    <div className="try" id="try">
      <div className="try-head"><h2 className="sec" style={{ marginBottom: 8 }}>Try a guaranteed call</h2>
        <p className="muted" style={{ margin: 0 }}>You pay {tusd(terms.price)} tUSD8 and sign once. No gas. If the answer misses {terms.promise} blocks (about {blocksToSeconds(terms.promise)} seconds), it comes back to you plus {terms.compBps / 100}%.</p></div>

      {!w.hasWallet && <div className="stack"><Note>Buying a call needs a browser wallet such as MetaMask, set to Aevum testnet. No wallet yet? You can still see how a call settles below.</Note><div className="row-actions"><button className="btn" onClick={() => document.getElementById("recent")?.scrollIntoView({ behavior: "smooth" })}>See a real settled call</button></div></div>}
      {w.hasWallet && !w.account && <div className="row-actions"><button className="btn primary lg" onClick={w.connect} disabled={w.connecting}>{w.connecting ? "Check your wallet..." : "Connect wallet"}</button></div>}
      {w.account && w.chainId !== aevum.id && <div className="stack"><Note problem>Your wallet is on another network. Tach runs on Aevum testnet.</Note><div className="row-actions"><button className="btn primary" onClick={w.switchNetwork}>Switch to Aevum testnet</button></div></div>}

      {!onChain && w.error && <Note problem>{w.error}</Note>}

      {onChain && (
        <form className="f" onSubmit={(e) => { e.preventDefault(); if (!busy) void go(); }} style={{ maxWidth: 640 }}>
          <label className="fld">{hint?.label}
            {hint?.multiline ? <textarea rows={3} maxLength={2000} placeholder={hint.placeholder} value={value} onChange={(e) => setValue(e.target.value)} /> :
              <input type="text" placeholder={hint?.placeholder} value={value} onChange={(e) => setValue(e.target.value)} />}
          </label>
          <div className="mono small muted">Your balance: {bal === null ? "..." : `${tusd(bal)} tUSD8`}{ready === null && " / Checking the service"}{ready === false && " / Waking the seller, this takes up to a minute"}{ready && " / Ready"}</div>
          {low && <Note problem>Your wallet holds {tusd(bal ?? 0n)} tUSD8 and this call costs {tusd(terms.price)}. You need test tUSD8 on Aevum testnet to try a call.</Note>}
          <div className="row-actions"><button className="btn primary lg" type="submit" disabled={busy || low || !value.trim() || terms.paused || !ready}>{phase === "quoting" ? "Getting your quote..." : phase === "signing" ? "Confirm in your wallet..." : phase === "waiting" ? "Waiting for the answer..." : !ready ? "Waking the seller..." : `Buy for ${tusd(terms.price)} tUSD8`}</button></div>
          {terms.paused && <Note problem>This listing is paused by its seller.</Note>}
          {phase === "waiting" && <p className="small muted">Your payment is in escrow. The seller has {terms.promise} blocks, about {Math.round(terms.promise * 1.02)} seconds, once the gateway stamps your request.</p>}
        </form>
      )}

      {phase === "error" && msg && <Note problem>{msg}</Note>}

      {res && phase === "answered" && (
        <article className="plate" style={{ marginTop: 24 }}>
          <div className="plate-head"><Status kind={res.withinPromise ? "on-time" : "late"}>{res.withinPromise ? "Delivered on time" : "Delivered late"}</Status><span className="mono muted">ticket {short(res.ticketId, 8, 4)}</span></div>
          <Ruler s={{ promise: terms.promise, settle: terms.promise + terms.collectWindow, elapsed: res.deliveredAt ?? terms.promise, deliveredAt: res.deliveredAt ?? null, refunded: false }} />
          <h3>The answer</h3>
          <pre className="answer">{typeof res.answer === "string" ? res.answer : JSON.stringify(res.answer, null, 2)}</pre>
          <p className="small" style={{ margin: 0 }}>{settled === "collected" ? "The seller has collected the payment." : "The seller will collect the payment once the proofs are posted."}{meta.id !== "atlas" && " Answer quality is not guaranteed."}</p>
          <div className="chain"><b>chain</b> paid {tusd(res.price)} tUSD8 / delivered at block <Ex kind="block" id={res.deliveryBlock ?? 0} /> / ticket <Ex kind="address" id={meta.address}>listing</Ex></div>
        </article>
      )}

      {res && phase === "refund" && (
        <article className="plate" style={{ marginTop: 24 }}>
          <div className="plate-head"><Status kind="refunded">{settled === "refunded" ? "Refunded plus compensation" : "Refund on its way"}</Status><span className="mono muted">ticket {short(res.ticketId, 8, 4)}</span></div>
          <p style={{ margin: 0 }}>This call missed its promise. {(res.reason ?? "").charAt(0).toUpperCase() + (res.reason ?? "").slice(1)}.</p>
          <p className="small" style={{ margin: 0 }}>You get {tusd(res.price)} tUSD8 back plus {tusd(res.compensation)} tUSD8 in compensation from the seller's bond. Nothing to file. {settled === "refunded" ? "It has landed in your wallet." : "The refund settles on its own after the collect window, about a minute."}</p>
          <div className="chain"><b>chain</b> ticket <Ex kind="address" id={meta.address}>{short(res.ticketId, 8, 4)}</Ex> / state {settled}</div>
        </article>
      )}
      <Receipts key={phase} meta={meta} />
    </div>
  );
}
