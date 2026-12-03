import { LISTINGS } from "../config";
import { readTerms, tusd } from "../chain";
import { useAsync } from "../ui";
import { LivePanel } from "../LivePanel";

const FAQ: [string, string][] = [
  ["What if the answer is wrong?", "Tach checks timing and the fields a seller promised, plus any fact it can verify against the chain. It does not judge whether an answer is good. Each call lists exactly what it checks."],
  ["Who pays me back?", "The seller's bond. Every seller locks a bond before selling. When a call misses its deadline, your price returns from escrow and the extra comes out of that bond."],
  ["Do I have to file a claim?", "No. There are no claims, disputes or referees. The seller has to prove an on-time delivery. If they can't, anyone can trigger the refund and it goes straight to the buyer."],
  ["What does it cost?", "The price shown on the call, nothing more. You sign once and pay no gas. The seller pays a small fee only when they get paid."],
  ["Is this real money?", "Not yet. Tach runs on the Aevum testnet with test tokens. Every number on this site is read from the chain."],
];

export function Landing() {
  const terms = useAsync(() => Promise.all(LISTINGS.map((l) => readTerms(l.address))), []);
  return (
    <>
      <section className="hero-xl">
        <div className="hero-copy">
          <span className="eyebrow">Paid calls for AI agents</span>
          <h1>Late answer? Money back.</h1>
          <p className="lede">Your agent pays for an API call. If the answer misses its deadline, the payment returns on its own, with extra on top. Nobody files anything.</p>
          <div className="row-actions">
            <a className="btn primary go lg" href="#/start">Run a test call</a>
            <a className="btn lg" href="#/" onClick={(e) => { e.preventDefault(); document.getElementById("how")?.scrollIntoView({ behavior: "smooth" }); }}>See how the refund works</a>
          </div>
        </div>
        <LivePanel />
      </section>

      <section id="how" className="band">
        <div className="wrap">
          <span className="label">Where your money goes</span>
          <h2 className="sec">Held, timed, settled.</h2>
          <div className="grid three steps3">
            <div><div className="n">01</div><h3>Held</h3><p>Your payment goes into escrow. The seller can't touch it yet.</p></div>
            <div><div className="n">02</div><h3>Timed</h3><p>The gateway starts a clock when it forwards your request, and stops it only when a valid answer comes back.</p></div>
            <div><div className="n">03</div><h3>Settled</h3><p>On time: the seller is paid. Late: the price comes back to you, plus extra from the seller's bond.</p></div>
          </div>
        </div>
      </section>

      <section className="block"><span className="label">Pick a call</span>
        <h2 className="sec">Three calls you can buy today.</h2>
        <div className="grid three">
          {LISTINGS.map((l, i) => { const t = terms.data?.[i]; return (
            <a key={l.id} className="product" href={`#/listing/${l.id}`}>
              <h3>{l.name}</h3>
              <p>{l.line}</p>
              <div className="price">{t ? tusd(t.price) : "..."} <span>tUSD8 per call</span></div>
              <dl className="kv mono"><dt>Deadline</dt><dd>{t ? `${t.promise} blocks` : "..."}</dd><dt>If late</dt><dd>{t ? `refund + ${t.compBps / 100}%` : "..."}</dd></dl>
              <span className="more">Open this call</span>
            </a>); })}
        </div>
      </section>

      <section className="block"><span className="label">Who pays when it's late</span>
        <h2 className="sec">The seller does. Not you.</h2>
        <div className="grid two">
          <div><h3>Escrow</h3><p>Your payment reaches the seller only after they prove an on-time delivery on the chain. If the gateway goes down, the default result is your money back.</p></div>
          <div><h3>Bonds</h3><p>Sellers lock a bond that covers your compensation. There are no star ratings to fake. The record of delivered and refunded calls is read from the contracts.</p></div>
        </div>
      </section>

      <section className="strip">
        <div className="strip-in">
          <div><h2 className="sec" style={{ marginBottom: 8 }}>First time here?</h2><p className="muted" style={{ margin: 0 }}>A five-step walkthrough takes you from no wallet to your first guaranteed call.</p></div>
          <div className="row-actions"><a className="btn primary go lg" href="#/start">Start the walkthrough</a><a className="btn lg" href="#/app">I run AI agents</a></div>
        </div>
      </section>

      <section className="block" style={{ borderBottom: 0 }}><span className="label">Before you ask</span>
        <h2 className="sec">Quick answers.</h2>
        <div className="faq">{FAQ.map(([q, a]) => <details key={q}><summary>{q}</summary><p>{a}</p></details>)}</div>
      </section>
    </>
  );
}
