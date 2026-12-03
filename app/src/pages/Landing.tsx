import { LISTINGS } from "../config";
import { readTerms, loadTickets, tusd, blocksToSeconds, type TicketView, type Terms } from "../chain";
import { Ex, TicketRow, useAsync, Record, Note } from "../ui";
import { FACTORY, TOKEN } from "../config";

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
      <section className="hero">
        <div>
          <div className="numeral" aria-label={`${promise} blocks`}>{promise}</div>
          <h1 style={{ fontSize: "clamp(1.75rem,4vw,2.5rem)", marginTop: 16 }}>blocks, or your money back.</h1>
          <p className="lede" style={{ marginTop: 16 }}>Tach holds the price of an agent call in escrow. If the answer misses its promise, the buyer gets the price back plus compensation from the seller's bond. About {blocksToSeconds(promise)} seconds, approximate.</p>
          <div className="row-actions" style={{ marginTop: 24 }}>
            <a className="btn primary" href="#/listing/atlas" style={{ textDecoration: "none", display: "inline-flex", alignItems: "center" }}>See a listing</a>
            <a className="btn" href="#/app" style={{ textDecoration: "none", display: "inline-flex", alignItems: "center" }}>Open the owner app</a>
          </div>
        </div>
        <div>
          {latest.loading && <p className="warm">Reading the latest real call from the chain and gateway. The gateway sleeps when idle and can take up to a minute to wake.</p>}
          {latest.data && <><TicketRow t={latest.data} /><p className="label" style={{ marginTop: 8 }}>A real ticket from the testnet, not a mock</p></>}
          {!latest.loading && !latest.data && <Note>No settled tickets in the recent window. The record below still reads from the chain.</Note>}
        </div>
      </section>

      <section className="block"><span className="label">01 How a call works</span>
        <ol className="steps">
          <li><div><b>The agent signs a payment.</b> One gasless tUSD8 signature. The price goes into escrow, not to the seller.</div></li>
          <li><div><b>The gateway stamps the request.</b> It checks the input first, so a bad request is refused before any payment.</div></li>
          <li><div><b>The gateway forwards it and checks the answer.</b> It stamps the delivery only if every promised field is present and any checkable fact matches the chain.</div></li>
          <li><div><b>The seller collects with proofs, or anyone triggers the refund.</b> Within the promise, counted in blocks, the seller is paid. Otherwise the price comes back plus compensation. There are no claims, disputes or arbiters.</div></li>
        </ol>
      </section>

      <section className="block"><span className="label">02 What is guaranteed, and what is not</span>
        <div className="grid two">
          <div><h3>Guaranteed</h3><p>Timing, counted in Aevum blocks. The presence of every field the listing promised. For Atlas, that the transaction facts match the chain.</p></div>
          <div><h3>Not guaranteed</h3><p>That an answer is correct or good. A Lumen reply that arrives on time with all its fields is collected, even if it is weak. Each listing says exactly what it checks.</p></div>
        </div>
      </section>

      <section className="block"><span className="label">03 Live record</span>
        <div className="tablewrap"><table className="t">
          <thead><tr><th className="label">Listing</th><th className="label">Price</th><th className="label">Promise</th><th className="label">Bond</th><th className="label">Record</th></tr></thead>
          <tbody>{LISTINGS.map((l, i) => { const t = terms.data?.[i]; return (
            <tr key={l.id}><td><a href={`#/listing/${l.id}`}><b>{l.name}</b></a><div className="small muted">{l.line}</div></td>
              <td className="mono">{t ? tusd(t.price) : "..."}</td><td className="mono">{t ? `${t.promise} blocks` : "..."}</td>
              <td className="mono">{t ? tusd(t.bond) : "..."}</td><td>{t ? <Record terms={t} /> : "..."}</td></tr>); })}</tbody>
        </table></div>
        <p className="small muted" style={{ marginTop: 16 }}>Counts come from the contracts. Some refunds on FX came from deliberate fault tests during development. A percentage appears only after 30 settled tickets.</p>
      </section>

      <section className="block" style={{ borderBottom: 0 }}><span className="label">04 Contracts and proof</span>
        <dl className="kv mono">
          <dt>TachFactory</dt><dd><Ex kind="address" id={FACTORY} /></dd>
          <dt>tUSD8</dt><dd><Ex kind="address" id={TOKEN} /></dd>
          {LISTINGS.map((l) => (<><dt key={l.id + "k"}>{l.name}</dt><dd key={l.id + "v"}><Ex kind="address" id={l.address} /></dd></>))}
        </dl>
      </section>
    </>
  );
}
