import { useEffect, useState, type ReactNode } from "react";
import { pub, short, tusd, blocksToSeconds, type TicketView, type Terms } from "./chain";
import { EXPLORER, byId } from "./config";
import { Ruler } from "./Ruler";

export function useHead(ms = 3000) {
  const [head, setHead] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    const tick = () => pub.getBlockNumber().then((b) => live && setHead(Number(b))).catch(() => {});
    tick(); const t = setInterval(tick, ms);
    return () => { live = false; clearInterval(t); };
  }, [ms]);
  return head;
}

export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [state, set] = useState<{ data?: T; error?: string; loading: boolean }>({ loading: true });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true; set((s) => ({ ...s, loading: true }));
    fn().then((data) => live && set({ data, loading: false })).catch((e) => live && set({ error: e?.shortMessage ?? e?.message ?? "Failed", loading: false }));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return { ...state, retry: () => setTick((n) => n + 1) };
}

export const Ex = ({ kind, id, children }: { kind: "tx" | "address" | "block"; id: string | number; children?: ReactNode }) => (
  <a href={`${EXPLORER}/${kind}/${id}`} target="_blank" rel="noreferrer">{children ?? (typeof id === "string" ? short(id) : id)}</a>
);

export function Status({ kind, children }: { kind: "on-time" | "waiting" | "late" | "refunded" | "problem"; children: ReactNode }) {
  return <span className={`status ${kind}`}>{children}</span>;
}

export function ticketStatus(t: TicketView) {
  if (t.state === "collected") return <Status kind="on-time">Collected</Status>;
  if (t.state === "refunded") return <Status kind="refunded">Refunded plus compensation</Status>;
  if (t.refundOpen) return <Status kind="late">Refund open to anyone</Status>;
  return <Status kind="waiting">Held</Status>;
}

export function ticketSentence(t: TicketView) {
  if (t.deliveredAt != null) {
    const on = t.deliveredAt <= t.promise;
    return `Delivered ${t.deliveredAt} blocks after the request. Promise was ${t.promise}.${on ? "" : " Late."}`;
  }
  if (t.state === "refunded") return `No delivery within ${t.promise} blocks. Price back plus compensation.`;
  if (t.state === "collected") return `Delivered within ${t.promise} blocks.`;
  return `Promise is ${t.promise} blocks.`;
}

export function TicketRow({ t }: { t: TicketView }) {
  const elapsed = Math.max(t.head - t.originBlock, 0);
  return (
    <article className="plate">
      <div className="plate-head">{ticketStatus(t)}<span className="mono muted"><Ex kind="address" id={t.listingAddress}>{t.listing}</Ex> / ticket {short(t.id, 8, 4)}</span></div>
      <Ruler s={{ promise: t.promise, settle: Math.max(t.settlesAt - t.originBlock, t.promise + 1), elapsed: t.deliveredAt ?? Math.min(elapsed, t.promise + 1), deliveredAt: t.deliveredAt, refunded: t.state === "refunded" }} />
      <p className="small">{ticketSentence(t)}</p>
      <div className="chain"><b>chain</b> price {tusd(t.price)} tUSD8{t.state === "refunded" ? ` / compensation ${tusd(t.compensation)}` : ""} / bought at block <Ex kind="block" id={t.originBlock} /></div>
    </article>
  );
}

export function BondBar({ terms, compact = false }: { terms: Terms; compact?: boolean }) {
  const total = terms.bond === 0n ? 1n : terms.bond;
  const pct = Number((terms.committed * 10000n) / total) / 100;
  if (compact) return (
    <div className="bond">
      <div className="label">Backed by a {tusd(terms.bond)} tUSD8 bond{terms.committed > 0n ? `, ${tusd(terms.committed)} reserved for open calls` : ""}</div>
      {terms.committed > 0n && <div className="bond-track"><div className="bond-fill" style={{ width: "100%", opacity: 0.14 }} /><div className="bond-open" style={{ width: `${pct}%` }} /></div>}
    </div>
  );
  return (
    <div className="bond">
      <div className="label">Bond {tusd(terms.bond)} tUSD8 / reserved for open tickets {tusd(terms.committed)}</div>
      <div className="bond-track"><div className="bond-fill" style={{ width: "100%", opacity: 0.14 }} /><div className="bond-open" style={{ width: `${pct}%` }} /></div>
      <div className="mono muted small">Free to withdraw: {tusd(terms.bond - terms.committed)} tUSD8</div>
    </div>
  );
}

// A listing never shows a headline percentage under 30 settled tickets. It shows counts.
export function Record({ terms, compact = false }: { terms: Terms; compact?: boolean }) {
  const n = terms.delivered + terms.refunded;
  return (
    <div className="sample">
      <span>{terms.delivered} collected / {terms.refunded} refunded / {n} settled</span>
      {n >= 30 ? <span>{Math.round((terms.delivered * 100) / n)}% on time</span> : !compact && <span>A percentage appears after 30 settled calls.</span>}
    </div>
  );
}

export const Note = ({ children, problem }: { children: ReactNode; problem?: boolean }) => (
  <p className={problem ? "problem-note" : "small muted"} role={problem ? "alert" : undefined}>{children}</p>
);

const ago = (blocks: number) => { const s = Math.round(blocks * 1.02); return s < 90 ? `${s} s ago` : s < 5400 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`; };

export function callSentence(t: TicketView, name: string) {
  const prom = blocksToSeconds(t.promise);
  if (t.state === "refunded") return `${name} call missed its ${prom} s promise. The buyer got ${tusd(t.price + t.compensation)} tUSD8 back.`;
  if (t.refundOpen) return `${name} call missed its ${prom} s promise. A refund is waiting and anyone can trigger it.`;
  if (t.deliveredAt != null) return `${name} call answered in ${blocksToSeconds(t.deliveredAt)}\u00a0s, promise was ${prom}\u00a0s. ${t.state === "collected" ? "Seller paid." : "Waiting for the seller to collect."}`;
  if (t.state === "collected") return `${name} call answered inside its ${prom} s promise. Seller paid.`;
  return `${name} call in progress. It has ${prom} s to deliver.`;
}

export function CallRow({ t }: { t: TicketView }) {
  const meta = byId(t.listing);
  const ok = t.state === "collected" || (t.state === "open" && t.deliveredAt != null && t.deliveredAt <= t.promise);
  const bad = t.state === "refunded" || t.refundOpen;
  return (
    <article className={`callrow ${bad ? "bad" : ok ? "ok" : "wait"}`}>
      <span className="callmark" aria-hidden="true" />
      <div className="calltext">
        <p>{callSentence(t, meta?.name ?? t.listing)}</p>
        <div className="mono small muted">{ago(Math.max(t.head - t.originBlock, 0))} / ticket <Ex kind="address" id={t.listingAddress}>{short(t.id, 8, 4)}</Ex></div>
        <details className="more"><summary>Show the timeline</summary><TicketRow t={t} /></details>
      </div>
    </article>
  );
}

export type Step = { label: string; done: boolean; hint: string; target: string };
export function Checklist({ steps }: { steps: Step[] }) {
  const next = steps.findIndex((x) => !x.done);
  const go = (id: string) => (id === "top" ? window.scrollTo({ top: 0, behavior: "smooth" }) : document.getElementById(id)?.scrollIntoView({ behavior: "smooth" }));
  return (
    <div className="checklist" aria-label="Setup progress">
      <ol className="mini-steps">
        {steps.map((x, i) => <li key={x.label} className={x.done ? "done" : i === next ? "next" : ""} aria-current={i === next ? "step" : undefined}>{x.done ? "Done: " : ""}{x.label}</li>)}
      </ol>
      {next >= 0 ? <div className="row-actions"><button className="btn primary" onClick={() => go(steps[next].target)}>Next: {steps[next].label}</button><span className="small muted">{steps[next].hint}</span></div>
        : <p className="small muted">Everything is set up. Your agent's calls appear in the feed below.</p>}
    </div>
  );
}
