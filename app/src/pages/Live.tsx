import { LISTINGS } from "../config";
import { loadTickets, type TicketView } from "../chain";
import { CallRow, Note, useAsync } from "../ui";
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
