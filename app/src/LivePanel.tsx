import { useEffect } from "react";
import { readStats, tusd } from "./chain";
import { useAsync, useHead } from "./ui";

// Live numbers read straight from the contracts. Nothing here is typed in by hand.
export function LivePanel({ id = "live-panel" }: { id?: string }) {
  const stats = useAsync(readStats, []);
  const head = useHead();
  useEffect(() => { const t = setInterval(stats.retry, 20000); return () => clearInterval(t); }, [stats.retry]);
  const s = stats.data;
  const cell = (n: string | number | undefined, label: string, note: string) => (
    <div className="stat">
      <div className="stat-n">{n ?? <span className="skel-line" />}</div>
      <div className="stat-l">{label}</div>
      <div className="stat-note">{note}</div>
    </div>
  );
  return (
    <aside className="live" id={id} aria-label="Tach live numbers">
      <div className="live-head">
        <span className="live-tag"><i className="pulse" /> Live on Aevum testnet</span>
        <span className="mono live-block">block {head ? head.toLocaleString("en-US") : "..."}</span>
      </div>
      <p className="live-intro">Everything Tach has done so far:</p>
      <div className="stats">
        {cell(s?.calls, "Calls guaranteed", "Each one escrowed and timed")}
        {cell(s?.onTime, "Delivered on time", "Seller paid, no dispute")}
        {cell(s?.refunded, "Refunded automatically", "Buyers repaid, no claim filed")}
        {cell(s ? tusd(s.bonds) : undefined, "tUSD8 backing the sellers", "Deposits that pay the refunds")}
      </div>
      {stats.error && <p className="live-err">Could not read the chain just now. <button className="linklike" onClick={stats.retry}>Try again</button></p>}
      <p className="live-foot">Counts cover Atlas, Lumen and FX. Every figure is read from the contracts, not typed in.</p>
    </aside>
  );
}
