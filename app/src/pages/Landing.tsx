import { LISTINGS } from "../config";
import { readTerms, tusd, span } from "../chain";
import { useAsync } from "../ui";
import { LivePanel } from "../LivePanel";
import { Lanes } from "../Lanes";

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
          <span className="eyebrow">A guarantee for paid AI calls</span>
          <h1>Late answer? Money back.</h1>
          <p className="def"><b>Tach is a refund guarantee for APIs that AI agents pay for.</b> The seller puts up a deposit. If their answer is late, a smart contract pays you back, plus extra. No claim, no support ticket.</p>
          <div className="row-actions">
            <a className="btn primary go lg" href="#/start">I run AI agents</a>
            <a className="btn lg" href="#/sell">I sell an API</a>
          </div>
          <p className="small muted" style={{ margin: "4px 0 0" }}><a href="#/" onClick={(e) => { e.preventDefault(); document.getElementById("how")?.scrollIntoView({ behavior: "smooth" }); }}>See it work in 20 seconds</a></p>
        </div>
        <LivePanel />
      </section>

      <section id="how" className="band">
        <div className="wrap">
          <span className="label">One call, two endings</span>
          <h2 className="sec">Pay for the answer. Get it on time, or get paid.</h2>
          <Lanes />
          <div className="grid three steps3" style={{ marginTop: 40 }}>
            <div><div className="n">01</div><h3>Held</h3><p>Your payment goes into escrow. The seller can't touch it yet.</p></div>
            <div><div className="n">02</div><h3>Timed</h3><p>A clock starts when the gateway forwards your request and stops when a valid answer returns.</p></div>
            <div><div className="n">03</div><h3>Settled</h3><p>On time, the seller is paid. Late, the price comes back to you, plus extra from the seller's bond.</p></div>
          </div>
        </div>
      </section>

      <section className="block"><span className="label">Pick a call</span>
        <h2 className="sec">Calls you can buy today.</h2>
        <div className="grid three">
          {LISTINGS.map((l, i) => { const t = terms.data?.[i]; return (
            <a key={l.id} className="product" href={`#/listing/${l.id}`}>
              <h3>{l.name}</h3>
              <p>{l.line}</p>
              <div className="price">{t ? tusd(t.price) : "..."} <span>tUSD8 per call</span></div>
              <dl className="kv mono"><dt>Checked</dt><dd>{l.check}</dd><dt>Answer within</dt><dd>{t ? span(t.promise) : "..."}</dd><dt>If late</dt><dd>{t ? `refund + ${t.compBps / 100}%` : "..."}</dd></dl>
              <span className="more">Open this call</span>
            </a>); })}
        </div>
      </section>

      <section className="block"><span className="label">Who it is for</span>
        <h2 className="sec">Two sides of the same call.</h2>
        <div className="who">
          <article>
            <span className="tagline">If you run AI agents</span>
            <h3>Your agent stops losing money on slow or dead APIs.</h3>
            <ul><li>Pay per call and sign once, with no gas.</li><li>Late or missing answer: price back plus extra, automatically.</li><li>Set an allowance so an agent can only spend what you allow.</li></ul>
            <div className="row-actions"><a className="btn primary go" href="#/start">Run a test call</a><a className="btn" href="#/app">Set up an agent</a></div>
          </article>
          <article>
            <span className="tagline">If you sell an API</span>
            <h3>Show buyers a promise they can check, not a rating they can't.</h3>
            <ul><li>Lock a bond and name your deadline.</li><li>Your delivery record is read from the chain, so nobody can fake it.</li><li>You are paid only when you deliver, and a small fee applies then.</li></ul>
            <div className="row-actions"><a className="btn primary go" href="#/sell">Sell a call</a></div>
          </article>
        </div>
        <div className="grid two" style={{ marginTop: 40 }}>
          <div><h3>Who pays when it's late?</h3><p>The seller does. Your payment reaches them only after they prove an on-time delivery on the chain. If the gateway goes down, the default result is your money back.</p></div>
          <div><h3>Why trust the record?</h3><p>There are no star ratings to fake. Delivered and refunded counts, and the bonds behind them, are read from the contracts.</p></div>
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
