import { byId } from "../config";
import { readTerms, loadTickets, tusd, blocksToSeconds } from "../chain";
import { BondBar, Ex, Note, Record, TicketRow, useAsync } from "../ui";
import { TryCall } from "../TryCall";

export function Listing({ id }: { id: string }) {
  const meta = byId(id);
  const terms = useAsync(() => (meta ? readTerms(meta.address) : Promise.reject(new Error("Unknown listing"))), [id]);
  const tickets = useAsync(() => (meta ? loadTickets(meta, { limit: 10 }) : Promise.resolve([])), [id]);
  if (!meta) return <section className="block"><h1>Listing not found</h1><Note problem>No listing called {id}.</Note><p><a href="#/listings">Browse the catalog</a></p></section>;
  const t = terms.data;
  return (
    <>
      <section className="hero" style={{ paddingBottom: 40 }}>
        <div>
          <span className="label">Listing</span>
          <h1>{meta.name}</h1>
          <p className="lede" style={{ marginTop: 12 }}>{meta.line}</p>
          <div className="row-actions" style={{ marginTop: 20 }}><a className="btn primary" href="#try" onClick={(e) => { e.preventDefault(); document.getElementById("try")?.scrollIntoView({ behavior: "smooth" }); }}>Try this call</a></div>
          <nav aria-label="Listings" className="seg" style={{ marginTop: 16 }}>{["atlas", "lumen", "fx"].map((x) => <a key={x} href={`#/listing/${x}`} aria-current={x === id ? "page" : undefined}>{byId(x)?.name ?? x}</a>)}</nav>
        </div>
        <div>
          {terms.error && <Note problem>Could not read the chain: {terms.error}</Note>}
          {t && (
            <div className="plate">
              <dl className="kv mono">
                <dt>Price</dt><dd>{tusd(t.price)} tUSD8</dd>
                <dt>Promise</dt><dd>{t.promise} blocks, about&nbsp;{blocksToSeconds(t.promise)}&nbsp;s</dd>
                <dt>If late</dt><dd>refund + {t.compBps / 100}%</dd>
                <dt>Input</dt><dd>{meta.input}</dd>
                {t.paused && <><dt>Status</dt><dd>Paused by the seller</dd></>}
              </dl>
              <details className="more"><summary>More details</summary>
                <dl className="kv mono"><dt>Compensation paid from</dt><dd>the seller's bond</dd><dt>Seller fee</dt><dd>{t.feeBps / 100}%, on collect only</dd><dt>Ticket lifetime</dt><dd>{t.lifetime} blocks</dd><dt>Contract</dt><dd><Ex kind="address" id={meta.address} /></dd></dl>
              </details>
              <BondBar terms={t} compact />
              <Record terms={t} compact />
            </div>
          )}
        </div>
      </section>

      {t && <section className="block"><TryCall meta={meta} terms={t} /></section>}

      <section className="block"><span className="label">What this listing checks</span>
        <div className="grid two">
          <div><h3>Guaranteed</h3><ul>{meta.guarantee.map((g) => <li key={g}>{g}</li>)}</ul></div>
          <div><h3>Not guaranteed</h3><p>{meta.notGuaranteed}</p></div>
        </div>
      </section>

      <section className="block" id="recent" style={{ borderBottom: 0 }}><span className="label">Recent tickets</span>
        {tickets.loading && <div className="skel" aria-busy="true"><div /><div /><div /><p className="warm small muted">Reading tickets from the chain and the gateway. The gateway can take up to a minute to wake.</p></div>}
        {tickets.error && <div className="stack"><Note problem>Could not load tickets: {tickets.error}. Nothing is lost. The record above is read straight from the contract.</Note><div className="row-actions"><button className="btn" onClick={tickets.retry}>Try again</button></div></div>}
        {tickets.data?.partial && <div className="stack"><Note problem>Some of the record could not be read just now, so this list may be missing tickets. That does not mean there are none.</Note><div className="row-actions"><button className="btn" onClick={tickets.retry}>Try again</button></div></div>}
        {tickets.data && !tickets.data.partial && tickets.data.length === 0 && <Note>No tickets in the last 4000 blocks (about 70 minutes) and none delivered through the gateway. The counts above cover the full history.</Note>}
        <div className="stack">{tickets.data?.map((x) => <TicketRow key={x.id} t={x} />)}</div>
      </section>
    </>
  );
}
