import { byId, LISTINGS } from "../config";
import { readTerms, loadTickets, tusd, blocksToSeconds, fetchCatalog, metaFromGateway } from "../chain";
import { BondBar, Ex, Note, Record, CallRow, useAsync } from "../ui";
import { TryCall } from "../TryCall";

export function Listing({ id }: { id: string }) {
  const cat = useAsync(fetchCatalog, []);
  const found = cat.data?.listings.find((l) => l.id === id);
  const meta = byId(id) ?? (found ? metaFromGateway(found) : undefined);
  const terms = useAsync(() => (meta ? readTerms(meta.address) : Promise.reject(new Error("Unknown listing"))), [id, meta?.address]);
  const tickets = useAsync(() => (meta ? loadTickets(meta, { limit: 10 }) : Promise.resolve([])), [id, meta?.address]);
  if (!meta && cat.loading) return <section className="block"><div className="skel" aria-busy="true"><div /><div /><div /><p className="warm small muted">Looking up this listing. The gateway can take up to a minute to wake.</p></div></section>;
  if (!meta) return <section className="block"><h1>Listing not found</h1><Note problem>No listing called {id}.</Note><p><a href="#/listings">Browse the catalog</a></p></section>;
  const t = terms.data;
  return (
    <>
      <section className="hero" style={{ paddingBottom: 40 }}>
        <div>
          <span className="label">Listing</span>
          <h1>{meta.name}</h1>
          {meta.registered && <p className="small muted" style={{ margin: "4px 0 0" }}>Registered by its seller. The gateway checks timing and that every promised field is present. Tach did not write or vet this listing.</p>}
          <p className="lede" style={{ marginTop: 12 }}>{meta.line}</p>
          <div className="row-actions" style={{ marginTop: 20 }}><a className="btn primary" href="#try" onClick={(e) => { e.preventDefault(); document.getElementById("try")?.scrollIntoView({ behavior: "smooth" }); }}>Try this call</a></div>
          <nav aria-label="Listings" className="seg" style={{ marginTop: 16 }}>{[...LISTINGS.map((l) => l.id), ...(cat.data?.listings.filter((l) => l.registered).map((l) => l.id) ?? [])].map((x) => <a key={x} href={`#/listing/${x}`} aria-current={x === id ? "page" : undefined}>{byId(x)?.name ?? x}</a>)}</nav>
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
                <dl className="kv mono"><dt>Compensation paid from</dt><dd>the seller's bond</dd><dt>Seller fee</dt><dd>{t.feeBps / 100}%, on collect only</dd><dt>Witness</dt><dd><Ex kind="address" id={t.gateway} /> (stamps requests and deliveries)</dd><dt>Ticket lifetime</dt><dd>{t.lifetime} blocks</dd><dt>Contract</dt><dd><Ex kind="address" id={meta.address} /></dd></dl>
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

      <section className="block" id="recent" style={{ borderBottom: 0 }}><span className="label">Recent calls</span>
        {tickets.loading && <div className="skel" aria-busy="true"><div /><div /><div /><p className="warm small muted">Reading tickets from the chain and the gateway. The gateway can take up to a minute to wake.</p></div>}
        {tickets.error && <div className="stack"><Note problem>Could not load tickets: {tickets.error}. Nothing is lost. The record above is read straight from the contract.</Note><div className="row-actions"><button className="btn" onClick={tickets.retry}>Try again</button></div></div>}
        {tickets.data?.partial && <div className="stack"><Note problem>Some of the record could not be read just now, so this list may be missing tickets. That does not mean there are none.</Note><div className="row-actions"><button className="btn" onClick={tickets.retry}>Try again</button></div></div>}
        {tickets.data && !tickets.data.partial && tickets.data.length === 0 && <Note>No tickets in the last 4000 blocks (about 70 minutes) and none delivered through the gateway. The counts above cover the full history.</Note>}
        <div className="stack">{tickets.data?.map((x) => <CallRow key={x.id} t={x} />)}</div>
      </section>
    </>
  );
}
