/* Block Ruler. Ticks are real blocks. Nothing moves unless a block arrives.
   state: {promise, settle, elapsed, deliveredAt|null, refunded, refused}
   promise = promised blocks, settle = blocks from request to settlesAt, elapsed = blocks seen so far. */
const NS = "http://www.w3.org/2000/svg";
const el = (n, a = {}, t) => { const e = document.createElementNS(NS, n); for (const k in a) e.setAttribute(k, a[k]); if (t != null) e.textContent = t; return e; };

export function describe(s) {
  if (s.refused) return "Refused before payment. Not charged.";
  const p = `Promise ${s.promise} blocks.`;
  if (s.deliveredAt != null) {
    const on = s.deliveredAt <= s.promise;
    return `${p} Delivered at block ${s.deliveredAt}, ${on ? "on time" : "late, " + (s.deliveredAt - s.promise) + " blocks over"}.${s.refunded ? " Refunded." : ""}`;
  }
  if (s.refunded) return `${p} Never delivered. Refunded.`;
  return s.elapsed > s.promise ? `${p} Promise passed at block ${s.promise}, no delivery yet.` : `${p} Waiting, block ${s.elapsed}.`;
}

const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(es => { for (const e of es) { const h = e.target; if (h.__s && h.__w !== h.clientWidth) { h.__w = h.clientWidth; draw(h, h.__s); } } }) : null;
export function renderRuler(host, s) { host.__s = s; host.__w = host.clientWidth; if (ro) ro.observe(host); draw(host, s); }
function draw(host, s) {
  const W = Math.max(host.clientWidth || 720, 300), H = 96, x0 = 8, x2 = W - 8, x1 = Math.round(W * 0.72), y = 44, narrow = W < 520;
  const step = (x1 - x0) / s.promise, px = b => x0 + b * step;
  const svg = el("svg", { class: "ruler", viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": describe(s) });
  if (s.refused) {
    svg.append(el("line", { class: "base dash", x1: x0, x2: x2, y1: y, y2: y }), el("text", { x: x0, y: y + 28 }, "NOT CHARGED"));
    svg.append(el("text", { x: x2, y: y + 28, "text-anchor": "end" }, narrow ? "refused" : "refused before payment"));
    host.replaceChildren(svg); return;
  }
  svg.append(el("line", { class: "base", x1: x0, x2: x1, y1: y, y2: y }));
  for (let b = 0; b <= s.promise; b++) {
    const major = b % (narrow && s.promise > 10 ? 10 : 5) === 0 || b === s.promise, past = b <= s.elapsed;
    svg.append(el("line", { class: "t" + (past ? " past" : ""), x1: px(b), x2: px(b), y1: y - (major ? 12 : 7), y2: y }));
    if (major && b !== s.promise) svg.append(el("text", { x: px(b), y: y + 18, "text-anchor": "middle" }, b));
  }
  // compressed tail from promise to settle, with a break mark
  svg.append(el("line", { class: "base dash", x1: x1, x2: x2, y1: y, y2: y }));
  svg.append(el("path", { class: "brk", d: `M${x1 + 22} ${y - 8} l6 16 M${x1 + 30} ${y - 8} l6 16`, fill: "none" }));
  svg.append(el("line", { class: "t", x1: x2, x2: x2, y1: y - 12, y2: y }));
  svg.append(el("text", { x: x2, y: y + 18, "text-anchor": "end" }, narrow ? `${s.settle}` : `settle ${s.settle}`));
  // Needle at the promise limit
  svg.append(el("line", { class: "needle", x1: px(s.promise), x2: px(s.promise), y1: y - 30, y2: y + 4 }));
  svg.append(el("path", { class: "needle-t", d: `M${px(s.promise) - 4} ${y - 30} h8 l-4 7 z` }));
  svg.append(el("text", { class: "acc", x: px(s.promise), y: y - 36, "text-anchor": "middle" }, narrow ? `${s.promise}` : `PROMISE ${s.promise}`));
  // Delivery mark
  if (s.deliveredAt != null) {
    const on = s.deliveredAt <= s.promise;
    const dx = on ? px(s.deliveredAt) : x1 + 56 + Math.min(s.deliveredAt - s.promise, 6) * 6;
    if (!on) 
    svg.append(el("circle", { class: on ? "paid" : "late", cx: dx, cy: y, r: 6 }));
    svg.append(el("text", { class: on ? "ok" : "strong", x: dx, y: y - 14, "text-anchor": "middle" }, on ? `block ${s.deliveredAt}` : `late +${s.deliveredAt - s.promise}`));
  }
  if (s.refunded) {
    svg.append(el("rect", { class: "ref", x: x2 - 6, y: y - 6, width: 12, height: 12 }));
    svg.append(el("text", { class: "strong", x: x2, y: y + 34, "text-anchor": "end" }, narrow ? "REFUNDED" : "REFUNDED + COMPENSATION"));
  } else if (s.deliveredAt != null && s.deliveredAt <= s.promise) {
    svg.append(el("text", { class: "ok", x: x2, y: y + 34, "text-anchor": "end" }, narrow ? "COLLECTS" : "SELLER COLLECTS"));
  }
  host.replaceChildren(svg);
}
