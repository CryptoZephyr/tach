import { LISTINGS } from "../config";
import { readTerms, tusd, blocksToSeconds, span, fetchCatalog, metaFromGateway } from "../chain";
import { useAsync, Record } from "../ui";

export function Listings() {
  const all = useAsync(async () => {
    const cat = await fetchCatalog();
    const extra = cat.listings.filter((g) => g.registered).map(metaFromGateway);
    const metas = [...LISTINGS, ...extra];
    return { metas, terms: await Promise.all(metas.map((l) => readTerms(l.address).catch(() => null))) };
  }, []);
  const metas = all.data?.metas ?? LISTINGS;
  const terms = { data: all.data?.terms };
  return (
    <>
      <section className="page-head"><span className="eyebrow">Catalog</span><h1>Guaranteed calls</h1>
        <p className="lede">Pick a call. See the price, the promise and the record before you pay.</p></section>
      <section className="block" style={{ borderBottom: 0, paddingTop: 0 }}>
        <div className="grid three">
          {metas.map((l, i) => { const t = terms.data?.[i]; return (
            <a key={l.id} className="product" href={`#/listing/${l.id}`}>
              <h3>{l.name}{l.registered && <span className="small muted"> / registered by its seller</span>}</h3><p>{l.line}</p>
              <div className="price">{t ? tusd(t.price) : "..."} <span>tUSD8 per call</span></div>
              <dl className="kv mono"><dt>Checked</dt><dd>{l.check}</dd><dt>Answer within</dt><dd>{t ? span(t.promise) : "..."}</dd><dt>If late</dt><dd>{t ? `refund + ${t.compBps / 100}%` : "..."}</dd></dl>
              {t && <Record terms={t} compact />}
              <span className="more">See terms and record</span>
            </a>); })}
        </div>
      </section>
    </>
  );
}
