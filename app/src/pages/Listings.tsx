import { LISTINGS } from "../config";
import { readTerms, tusd, blocksToSeconds } from "../chain";
import { useAsync, Record } from "../ui";

export function Listings() {
  const terms = useAsync(() => Promise.all(LISTINGS.map((l) => readTerms(l.address))), []);
  return (
    <>
      <section className="page-head"><span className="eyebrow">Catalog</span><h1>Guaranteed calls</h1>
        <p className="lede">Pick a call. See the price, the promise and the record before you pay.</p></section>
      <section className="block" style={{ borderBottom: 0, paddingTop: 0 }}>
        <div className="grid three">
          {LISTINGS.map((l, i) => { const t = terms.data?.[i]; return (
            <a key={l.id} className="product" href={`#/listing/${l.id}`}>
              <h3>{l.name}</h3><p>{l.line}</p>
              <div className="price">{t ? tusd(t.price) : "..."} <span>tUSD8 per call</span></div>
              <dl className="kv mono"><dt>Promise</dt><dd>{t ? `${t.promise} blocks, about ${blocksToSeconds(t.promise)} s` : "..."}</dd><dt>If late</dt><dd>{t ? `refund + ${t.compBps / 100}%` : "..."}</dd></dl>
              {t && <Record terms={t} compact />}
              <span className="more">See terms and record</span>
            </a>); })}
        </div>
      </section>
    </>
  );
}
