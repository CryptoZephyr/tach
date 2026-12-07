import { useEffect, useRef, useState } from "react";

export type RulerState = { promise: number; settle: number; elapsed: number; deliveredAt: number | null; refunded: boolean; refused?: boolean };

export function describe(s: RulerState) {
  if (s.refused) return "Refused before payment. Not charged.";
  // One block is about one second, so the ruler counts seconds.
  const p = `Promise ${s.promise} seconds.`;
  if (s.deliveredAt != null) {
    const on = s.deliveredAt <= s.promise;
    return `${p} Delivered ${s.deliveredAt} seconds after the request, ${on ? "on time" : "late, " + (s.deliveredAt - s.promise) + " seconds over"}.${s.refunded ? " Refunded." : ""}`;
  }
  if (s.refunded) return `${p} Never delivered. Refunded.`;
  return s.elapsed > s.promise ? `${p} Time is up, no delivery yet.` : `${p} Waiting, ${s.elapsed} seconds in.`;
}

export function Ruler({ s }: { s: RulerState }) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(720);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const ro = new ResizeObserver(() => setW(Math.max(el.clientWidth, 300)));
    ro.observe(el); setW(Math.max(el.clientWidth, 300));
    return () => ro.disconnect();
  }, []);
  const narrow = w < 520, H = 96, x0 = 8, x2 = w - 8, x1 = Math.round(w * 0.72), y = 44;
  const step = (x1 - x0) / s.promise, px = (b: number) => x0 + b * step;
  const label = describe(s);

  let body;
  if (s.refused) {
    body = <>
      <line className="base dash" x1={x0} x2={x2} y1={y} y2={y} />
      <text x={x0} y={y + 28}>NOT CHARGED</text>
      <text x={x2} y={y + 28} textAnchor="end">{narrow ? "refused" : "refused before payment"}</text>
    </>;
  } else {
    const every = narrow && s.promise > 10 ? 10 : 5;
    const ticks = [];
    for (let b = 0; b <= s.promise; b++) {
      const major = b % every === 0 || b === s.promise;
      ticks.push(<line key={b} className={"t" + (b <= s.elapsed ? " past" : "")} x1={px(b)} x2={px(b)} y1={y - (major ? 12 : 7)} y2={y} />);
      if (major && b !== s.promise) ticks.push(<text key={"l" + b} x={px(b)} y={y + 18} textAnchor="middle">{b}</text>);
    }
    const on = s.deliveredAt != null && s.deliveredAt <= s.promise;
    const dx = s.deliveredAt == null ? 0 : on ? px(s.deliveredAt) : x1 + 56 + Math.min(s.deliveredAt - s.promise, 6) * 6;
    body = <>
      <line className="base" x1={x0} x2={x1} y1={y} y2={y} />
      {ticks}
      <line className="base dash" x1={x1} x2={x2} y1={y} y2={y} />
      <path className="brk" d={`M${x1 + 22} ${y - 8} l6 16 M${x1 + 30} ${y - 8} l6 16`} fill="none" />
      <line className="t" x1={x2} x2={x2} y1={y - 12} y2={y} />
      <text x={x2} y={y + 18} textAnchor="end">{narrow ? `${s.settle}s` : `settles at ${s.settle} s`}</text>
      <line className="needle" x1={px(s.promise)} x2={px(s.promise)} y1={y - 30} y2={y + 4} />
      <path className="needle-t" d={`M${px(s.promise) - 4} ${y - 30} h8 l-4 7 z`} />
      <text className="acc" x={px(s.promise)} y={y - 36} textAnchor="middle">{narrow ? `${s.promise}s` : `PROMISE ${s.promise} s`}</text>
      {s.deliveredAt != null && <>
        <circle className={on ? "paid" : "late"} cx={dx} cy={y} r={6} />
        <text className={on ? "ok" : "strong"} x={dx} y={y - 14} textAnchor="middle">{on ? `${s.deliveredAt} s` : `late +${s.deliveredAt - s.promise} s`}</text>
      </>}
      {s.refunded && <>
        <rect className="ref" x={x2 - 6} y={y - 6} width={12} height={12} />
        <text className="strong" x={x2} y={y + 34} textAnchor="end">{narrow ? "REFUNDED" : "REFUNDED + COMPENSATION"}</text>
      </>}
      {!s.refunded && on && <text className="ok" x={x2} y={y + 34} textAnchor="end">{narrow ? "COLLECTS" : "SELLER COLLECTS"}</text>}
    </>;
  }
  return <div ref={ref}><svg className="ruler" viewBox={`0 0 ${w} ${H}`} role="img" aria-label={label}>{body}</svg><span className="sr">{label}</span></div>;
}
