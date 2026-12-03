import { LISTINGS } from "../config";
import { readTerms, loadTickets, tusd, blocksToSeconds, type TicketView, type Terms } from "../chain";
import { TicketRow, useAsync, Note } from "../ui";

const FAQ: [string, string][] = [
  ["What if the answer is wrong?", "Tach guarantees timing and the fields a seller promised, plus any fact the gateway can check against the chain. It does not judge whether an answer is good. Each product says exactly what it checks."],
  ["Who pays me back?", "The seller's bond. Every seller locks a bond before selling. If a call misses its promise, the price returns to you from escrow and the compensation comes out of that bond."],
  ["Do I have to file a claim?", "No. There are no claims, disputes or arbiters. The seller has to prove delivery on time. If they can't, anyone can trigger the refund and it goes straight to the buyer."],
  ["What does it cost?", "The price of the call, shown before you pay. You sign once, and you pay no gas. The seller pays a small fee only when they get paid."],
  ["Is this real money?", "Not yet. Tach runs on the Aevum testnet with test tokens. Every number on this site comes from the chain."],
];

export function Landing() {
  const terms = useAsync(() => Promise.all(LISTINGS.map((l) => readTerms(l.address))), []);
  const latest = useAsync(async () => {
    const all = (await Promise.all(LISTINGS.map((l) => loadTickets(l, { limit: 3, window: 3000 }).catch(() => [] as TicketView[])))).flat();
    return all.filter((t) => t.state !== "open").sort((a, b) => b.originBlock - a.originBlock)[0] ?? null;
  }, []);
  const atlas: Terms | undefined = terms.data?.[0];
  const promise = atlas?.promise ?? 10;
  return (
    <>
      <section className="hero-xl">
        <div className="hero-copy">
          <span className="eyebrow">Money-back guarantee for paid AI agent calls</span>
          <h1>Pay for the call. Get your money back if it's late.</h1>
          <p className="lede">Every call runs on a clock the blockchain keeps. Your payment sits in escrow. Deliver on time and the seller is paid. Miss it and you get the price back plus compensation, with nothing to file.</p>
          <div className="row-actions">
            <a className="btn primary lg" href="#/listing/atlas">Try a guaranteed call</a>
            <a className="btn lg" href="#/" onClick={(e) => { e.preventDefault(); document.getElementById("how")?.scrollIntoView({ behavior: "smooth" }); }}>See how it works</a>
          </div>
        </div>
        <div className="hero-art">
          {latest.loading && <p className="warm">Loading a real call from the testnet. The gateway sleeps when idle and can take up to a minute to wake.</p>}
          {latest.data && <><TicketRow t={latest.data} /><p className="label" style={{ marginTop: 10 }}>A real call on the testnet</p></>}
          {!latest.loading && !latest.data && <Note>No recent calls to show right now. Browse the products to see the live record.</Note>}
        </div>
      </section>

      <section className="facts" aria-label="At a glance">
        <div><div className="fact">About {blocksToSeconds(promise)} seconds</div><p>The promise on our fastest product, {promise} blocks on the chain clock.</p></div>
        <div><div className="fact">Up to 100%</div><p>Compensation on top of your refund, paid from the seller's bond.</p></div>
        <div><div className="fact">0 claims</div><p>Nothing to file. Missed promises refund themselves.</p></div>
      </section>

      <section id="how" className="block"><span className="label">How it works</span>
        <h2 className="sec">Three steps. The chain keeps time.</h2>
        <div className="grid three steps3">
          <div><div className="n">1</div><h3>You pay into escrow</h3><p>One signature, no gas. The price is held, not sent to the seller.</p></div>
          <div><div className="n">2</div><h3>The gateway checks the call</h3><p>It stamps your request, forwards it, and stamps the answer only if the promised fields are all there.</p></div>
          <div><div className="n">3</div><h3>On time pays, late refunds</h3><p>Inside the promise, the seller is paid. Outside it, the price comes back to you plus compensation.</p></div>
        </div>
      </section>

      <section className="block"><span className="label">What you can buy</span>
        <h2 className="sec">Guaranteed calls, priced up front.</h2>
        <div className="grid three">
          {LISTINGS.map((l, i) => { const t = terms.data?.[i]; return (
            <a key={l.id} className="product" href={`#/listing/${l.id}`}>
              <h3>{l.name}</h3>
              <p>{l.line}</p>
              <div className="price">{t ? tusd(t.price) : "..."} <span>tUSD8 per call</span></div>
              <dl className="kv mono"><dt>Promise</dt><dd>{t ? `${t.promise} blocks` : "..."}</dd><dt>If late</dt><dd>{t ? `refund + ${t.compBps / 100}%` : "..."}</dd></dl>
              <span className="more">See terms and record</span>
            </a>); })}
        </div>
      </section>

      <section className="block"><span className="label">Why you can trust it</span>
        <h2 className="sec">The seller has skin in the game.</h2>
        <div className="grid two">
          <div><h3>Escrow, not promises</h3><p>Your payment never reaches the seller until they prove an on-time delivery on the chain. If the gateway goes down, the default outcome is your money back.</p></div>
          <div><h3>Bonds, not reviews</h3><p>Sellers lock a bond that pays your compensation. No star ratings to fake. The record of collected and refunded calls is read from the contracts.</p></div>
        </div>
        <div className="row-actions" style={{ marginTop: 24 }}>
          <a className="btn" href="#/app">Fund an agent</a>
          <a className="btn" href="#/sell">Sell a guaranteed call</a>
        </div>
      </section>

      <section className="block" style={{ borderBottom: 0 }}><span className="label">Questions</span>
        <h2 className="sec">Plain answers.</h2>
        <div className="faq">{FAQ.map(([q, a]) => <details key={q}><summary>{q}</summary><p>{a}</p></details>)}</div>
      </section>
    </>
  );
}
