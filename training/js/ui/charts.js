// Small dependency-free SVG charts: columns, lines (with an optional range band), scatter, and a route outline.
// All text is set with textContent, so activity names are never parsed as HTML. One y-axis per chart, always.

import { h } from "../core/dom.js";

const SVG_NS = "http://www.w3.org/2000/svg";

function svg(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}
function text(x, y, value, attrs = {}) {
  const t = svg("text", { x, y, ...attrs });
  t.textContent = value;
  return t;
}

const tip = h("div", { class: "tooltip", role: "tooltip" });
tip.hidden = true;
document.body.append(tip);
let touchTip = false;   // the tooltip on screen was opened by a finger (or pen), not a mouse
// rows: [swatch class or null, label, value]
export function showTip(event, title, rows = []) {
  tip.replaceChildren(h("strong", {}, title));
  for (const [swatch, label, value] of rows) {
    tip.append(h("div", { class: "row" },
      h("span", {}, swatch ? h("i", { class: `swatch ${swatch}` }) : null, label), h("b", {}, value)));
  }
  tip.hidden = false;
  touchTip = !!event.pointerType && event.pointerType !== "mouse";
  const pad = 14, rect = tip.getBoundingClientRect();
  let x = event.clientX + pad, y = event.clientY + pad;
  if (touchTip) {   // above the finger, centered on it, rather than under it
    x = event.clientX - rect.width / 2;
    y = event.clientY - rect.height - 2 * pad;
    if (y < 8) y = event.clientY + 2 * pad;
  }
  if (x + rect.width > innerWidth - 8) x = touchTip ? innerWidth - 8 - rect.width : event.clientX - rect.width - pad;
  if (y + rect.height > innerHeight - 8) y = event.clientY - rect.height - pad;
  tip.style.left = `${Math.max(8, x)}px`;
  tip.style.top = `${Math.max(8, y)}px`;
}
/** Hide the tooltip. Given the pointerleave of a lifted finger it does nothing and returns false: on a touch
 *  screen the tooltip stays until the next tap or a scroll (below). */
export function hideTip(event) {
  if (touchTip && event && event.type === "pointerleave") return false;
  tip.hidden = true;
  touchTip = false;
  return true;
}
// Touch screens have no hover: a tap on a chart tells the mark under the finger what a moving mouse would
// (its pointermove), so the tooltip shows; marks that open something when clicked still do.
document.addEventListener("pointerdown", (e) => {
  if (e.pointerType === "mouse" || !(e.target instanceof Element)) return;
  hideTip();
  if (!e.target.closest(".chart, .heatmap")) return;
  e.target.dispatchEvent(new PointerEvent("pointermove", { clientX: e.clientX, clientY: e.clientY, pointerType: e.pointerType || "touch", bubbles: true }));
});
addEventListener("scroll", () => { if (touchTip) hideTip(); }, { passive: true });

// Round steps for durations in seconds: 15 s, 30 s, 1/2/5/10/15/30 min, 1/2/5/10 h.
const TIME_STEPS = [15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 18000, 36000];
function niceStep(span, ticks = 4, time = false) {
  const raw = span / ticks;
  if (time) return TIME_STEPS.find((s) => s >= raw) || TIME_STEPS.at(-1);
  const exp = Math.pow(10, Math.floor(Math.log10(raw || 1)));
  for (const s of [1, 2, 2.5, 5, 10]) if (s * exp >= raw) return s * exp;
  return 10 * exp;
}
function scale(values, includeZero = true, ticks = 4, time = false) {
  const finite = values.filter((v) => v != null && isFinite(v));
  let lo = Math.min(...finite, includeZero ? 0 : Infinity), hi = Math.max(...finite, includeZero ? 0 : -Infinity);
  if (!finite.length) { lo = 0; hi = 1; }
  if (lo === hi) { lo -= 1; hi += 1; }
  const step = niceStep(hi - lo, ticks, time);
  lo = Math.floor(lo / step) * step;
  hi = Math.ceil(hi / step) * step;
  const out = [];
  for (let v = lo; v <= hi + step / 2; v += step) out.push(Math.round(v * 1000) / 1000);
  return { lo, hi, ticks: out };
}
// Rounded data-end, square at the baseline (bars going up or down).
function columnPath(x, y0, y1, w, r) {
  const up = y1 < y0, hgt = Math.abs(y0 - y1);
  r = Math.min(r, w / 2, hgt);
  if (hgt < 0.5) return "";
  if (up) return `M${x},${y0}V${y1 + r}Q${x},${y1} ${x + r},${y1}H${x + w - r}Q${x + w},${y1} ${x + w},${y1 + r}V${y0}Z`;
  return `M${x},${y0}V${y1 - r}Q${x},${y1} ${x + r},${y1}H${x + w - r}Q${x + w},${y1} ${x + w},${y1 - r}V${y0}Z`;
}
function linePath(points) {
  let d = "", pen = false;
  for (const p of points) {
    if (!p) { pen = false; continue; }
    d += `${pen ? "L" : "M"}${p[0].toFixed(1)},${p[1].toFixed(1)}`;
    pen = true;
  }
  return d;
}
function start(host, height, label) {
  host.replaceChildren();
  const width = Math.max(300, host.clientWidth || 700);
  const root = svg("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": label || "Chart" });
  host.append(root);
  return { width, root };
}
function yAxis(root, sc, yOf, m, width, format) {
  for (const v of sc.ticks) {
    const y = yOf(v);
    root.append(svg("line", { class: v === 0 ? "baseline" : "grid", x1: m.left, x2: width - m.right, y1: y, y2: y }));
    root.append(text(m.left - 8, y + 4, format(v), { "text-anchor": "end" }));
  }
}
function xLabels(root, labels, xOf, y, width, showTick) {
  const every = Math.ceil(labels.length / Math.max(2, Math.floor(width / 64)));
  labels.forEach((label, i) => { if (showTick ? showTick(i) : i % every === 0) root.append(text(xOf(i), y, label, { "text-anchor": "middle" })); });
}
const plain = (v) => v.toLocaleString();

// Columns: series [{cls, values}], stacked (with a 2px surface gap) or side by side.
export function columns(host, opts) {
  const { labels, series, stacked = false, tooltip, onClick, height = 240, yFormat = plain } = opts;
  const { width, root } = start(host, height, opts.label);
  const m = { top: 12, right: 10, bottom: 26, left: 52 };
  const totals = labels.map((_, i) => series.reduce((a, s) => a + (s.values[i] || 0), 0));
  const sc = scale(stacked ? totals : series.flatMap((s) => s.values));
  const plotH = height - m.top - m.bottom, plotW = width - m.left - m.right;
  const yOf = (v) => m.top + plotH - ((v - sc.lo) / (sc.hi - sc.lo)) * plotH;
  const band = plotW / labels.length, n = stacked ? 1 : series.length;
  const barW = Math.max(3, Math.min(26, (band - 6) / n - 2));
  const xOf = (i) => m.left + band * i + band / 2;
  yAxis(root, sc, yOf, m, width, yFormat);
  labels.forEach((_, i) => {
    const hit = svg("rect", { class: "hit" + (onClick ? " clickable" : ""), x: m.left + band * i, y: m.top, width: band, height: plotH, rx: 4 });
    root.append(hit);
    if (stacked) {
      const parts = series.filter((s) => (s.values[i] || 0) > 0);
      let base = 0;
      parts.forEach((s, k) => {
        const end = base + s.values[i], gap = k > 0 ? 2 : 0, x = xOf(i) - barW / 2;
        const y0 = yOf(base) - gap, y1 = yOf(end);
        const d = k === parts.length - 1 ? columnPath(x, y0, y1, barW, 4) : (y0 - y1 >= 0.5 ? `M${x},${y0}V${y1}H${x + barW}V${y0}Z` : "");
        if (d) root.append(svg("path", { class: s.cls, d, "pointer-events": "none" }));
        base = end;
      });
    } else {
      const groupW = n * barW + (n - 1) * 2;
      series.forEach((s, k) => {
        const v = s.values[i];
        if (!v) return;
        const x = xOf(i) - groupW / 2 + k * (barW + 2);
        root.append(svg("path", { class: s.clsFor ? s.clsFor(v) : s.cls, d: columnPath(x, yOf(0), yOf(v), barW, 4), "pointer-events": "none" }));
      });
    }
    if (tooltip) {
      hit.addEventListener("pointermove", (e) => showTip(e, ...tooltip(i)));
      hit.addEventListener("pointerleave", hideTip);
    }
    if (onClick) hit.addEventListener("click", () => { hideTip(); onClick(i); });
  });
  xLabels(root, labels, xOf, height - 8, width);
}

// Lines on a shared x (index). series [{cls, values, dashed, label}], band {lo: [], hi: [], cls} drawn behind.
// yTicks is about how many y steps to aim for; xTick(i) picks which x labels show; refX is an index that gets a vertical reference line,
// and markers [{index, label, cls, bottom}] get one each, labeled at the top (or bottom) unless that would overlap the previous label;
// a series label is written at its last point.
export function lines(host, opts) {
  const { labels, series, band, tooltip, onClick, height = 220, yFormat = plain, includeZero = true, refLines = [] } = opts;
  const { width, root } = start(host, height, opts.label);
  const m = { top: 12, right: 14, bottom: 26, left: 52 };
  const all = series.flatMap((s) => s.values).concat(band ? [...band.lo, ...band.hi] : [], refLines.map((r) => r.value));
  const sc = scale(all, includeZero, opts.yTicks || 4, opts.timeAxis);
  if (opts.reversed) sc.ticks.reverse();
  const plotH = height - m.top - m.bottom, plotW = width - m.left - m.right;
  const frac = (v) => (v - sc.lo) / (sc.hi - sc.lo);
  const yOf = (v) => (opts.reversed ? m.top + frac(v) * plotH : m.top + plotH - frac(v) * plotH);
  const xOf = (i) => m.left + (labels.length === 1 ? plotW / 2 : (plotW * i) / (labels.length - 1));
  yAxis(root, sc, yOf, m, width, yFormat);
  if (band) {
    const top = band.hi.map((v, i) => (v == null || band.lo[i] == null ? null : [xOf(i), yOf(v)]));
    let run = [];
    const flush = () => {
      if (run.length > 1) {
        const lower = run.map((i) => [xOf(i), yOf(band.lo[i])]).reverse();
        root.append(svg("path", { class: `band ${band.cls || ""}`, d: linePath(run.map((i) => top[i])) + linePath(lower).replace(/^M/, "L") + "Z" }));
      }
      run = [];
    };
    top.forEach((p, i) => (p ? run.push(i) : flush()));
    flush();
  }
  for (const r of refLines) {
    const y = yOf(r.value);
    root.append(svg("line", { class: "ref", x1: m.left, x2: width - m.right, y1: y, y2: y }));
    if (r.label) root.append(text(width - m.right, y - 5, r.label, { "text-anchor": "end", class: "ref-label" }));
  }
  if (opts.refX != null) root.append(svg("line", { class: "ref", x1: xOf(opts.refX), x2: xOf(opts.refX), y1: m.top, y2: m.top + plotH }));
  const lastLabel = { top: -Infinity, bottom: -Infinity };
  for (const mk of opts.markers || []) {
    const x = xOf(mk.index), row = mk.bottom ? "bottom" : "top";
    root.append(svg("line", { class: `ref ${mk.cls || ""}`, x1: x, x2: x, y1: m.top, y2: m.top + plotH }));
    if (mk.label && x - lastLabel[row] >= 8 + 7 * mk.label.length) {
      root.append(text(x, mk.bottom ? m.top + plotH - 4 : m.top + 10, mk.label, { "text-anchor": "middle", class: "ref-label line-label" }));
      lastLabel[row] = x;
    }
  }
  series.forEach((s) => {
    const pts = s.values.map((v, i) => (v == null ? null : [xOf(i), yOf(v)]));
    root.append(svg("path", { class: `line ${s.cls}${s.dashed ? " dashed" : ""}`, d: linePath(pts) }));
    if (s.dots) pts.forEach((p) => p && root.append(svg("circle", { class: `dot ${s.cls}`, cx: p[0], cy: p[1], r: 4 })));
    const last = pts.filter(Boolean).at(-1);
    if (s.label && last) root.append(text(last[0] - 6, last[1] + (s.labelBelow ? 30 : -8), s.label, { "text-anchor": "end", class: "ref-label line-label" }));
  });
  xLabels(root, labels, xOf, height - 8, width, opts.xTick);
  const cross = svg("line", { class: "crosshair", y1: m.top, y2: m.top + plotH, visibility: "hidden" });
  const dots = series.map((s) => svg("circle", { class: `dot ${s.cls}`, r: 4, visibility: "hidden" }));
  root.append(cross, ...dots);
  const hit = svg("rect", { class: "hit" + (onClick ? " clickable" : ""), x: m.left - 6, y: m.top, width: plotW + 12, height: plotH });
  root.append(hit);
  const indexAt = (e) => {
    const box = root.getBoundingClientRect(), x = ((e.clientX - box.left) / box.width) * width;
    return Math.max(0, Math.min(labels.length - 1, Math.round(((x - m.left) / plotW) * (labels.length - 1))));
  };
  hit.addEventListener("pointermove", (e) => {
    const i = indexAt(e);
    cross.setAttribute("x1", xOf(i)); cross.setAttribute("x2", xOf(i)); cross.setAttribute("visibility", "visible");
    series.forEach((s, k) => {
      const v = s.values[i];
      dots[k].setAttribute("visibility", v == null ? "hidden" : "visible");
      if (v != null) { dots[k].setAttribute("cx", xOf(i)); dots[k].setAttribute("cy", yOf(v)); }
    });
    if (tooltip) showTip(e, ...tooltip(i));
  });
  hit.addEventListener("pointerleave", (e) => {
    if (hideTip(e) === false) return;   // a finger lifted: the tooltip and its marker stay (see hideTip)
    cross.setAttribute("visibility", "hidden"); dots.forEach((d) => d.setAttribute("visibility", "hidden"));
  });
  if (onClick) hit.addEventListener("click", (e) => { hideTip(); onClick(indexAt(e)); });
}

// Scatter: points [{x, y, cls}] with numeric x (e.g. a timestamp) and y. Hover and click per dot.
export function scatter(host, opts) {
  const { points, tooltip, onClick, height = 240, xFormat = plain, yFormat = plain, includeZero = false } = opts;
  const { width, root } = start(host, height, opts.label);
  const m = { top: 12, right: 14, bottom: 26, left: 56 };
  if (!points.length) { host.replaceChildren(h("p", { class: "empty-note" }, opts.empty || "Nothing to show yet.")); return; }
  const sy = scale(points.map((p) => p.y), includeZero, 4, opts.timeAxis);
  if (opts.reversed) sy.ticks.reverse();
  const xs = points.map((p) => p.x), x0 = Math.min(...xs), x1 = Math.max(...xs) === x0 ? x0 + 1 : Math.max(...xs);
  const plotH = height - m.top - m.bottom, plotW = width - m.left - m.right;
  const frac = (v) => (v - sy.lo) / (sy.hi - sy.lo);
  const yOf = (v) => (opts.reversed ? m.top + frac(v) * plotH : m.top + plotH - frac(v) * plotH);
  const xOf = (v) => m.left + ((v - x0) / (x1 - x0)) * plotW;
  yAxis(root, sy, yOf, m, width, yFormat);
  const n = Math.max(2, Math.floor(plotW / 110));
  for (let k = 0; k <= n; k++) {
    const v = x0 + ((x1 - x0) * k) / n;
    root.append(text(xOf(v), height - 8, xFormat(v), { "text-anchor": k === 0 ? "start" : k === n ? "end" : "middle" }));
  }
  for (const p of points) {
    const dot = svg("circle", { class: `dot ${p.cls || "s1"}${onClick ? " clickable" : ""}`, cx: xOf(p.x), cy: yOf(p.y), r: 4.5 });
    const hit = svg("circle", { class: "hit-dot" + (onClick ? " clickable" : ""), cx: xOf(p.x), cy: yOf(p.y), r: 10 });
    root.append(dot, hit);
    if (tooltip) {
      hit.addEventListener("pointermove", (e) => showTip(e, ...tooltip(p)));
      hit.addEventListener("pointerleave", hideTip);
    }
    if (onClick) hit.addEventListener("click", () => { hideTip(); onClick(p); });
  }
}

// Horizontal bars for a few labelled values (zones). rows [{label, value, cls, sub}]
export function hbars(host, rows, opts = {}) {
  host.replaceChildren();
  const width = Math.max(300, host.clientWidth || 500), rowH = 28, labelW = 70, valueW = 90;
  const height = rows.length * rowH + 4, plotW = width - labelW - valueW;
  const max = Math.max(...rows.map((r) => r.value), 0.0001);
  const root = svg("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": opts.label || "Bar chart" });
  rows.forEach((r, i) => {
    const y = i * rowH + 4, barH = 16, w = Math.max(r.value > 0 ? 2 : 0, (r.value / max) * plotW);
    root.append(text(labelW - 10, y + 12, r.label, { "text-anchor": "end", class: "bar-label" }));
    if (w) root.append(svg("path", { class: r.cls || "s1", d: `M${labelW},${y}H${labelW + w - Math.min(4, w)}Q${labelW + w},${y} ${labelW + w},${y + 4}V${y + barH - 4}Q${labelW + w},${y + barH} ${labelW + w - Math.min(4, w)},${y + barH}H${labelW}Z` }));
    root.append(text(labelW + w + 6, y + 12, r.text, { class: "bar-label" }));
  });
  host.append(root);
}

// The GPS track as an outline (no map tiles: nothing is sent anywhere). points [[lat, lon], ...]
export function route(host, points, height = 320) {
  host.replaceChildren();
  if (points.length < 2) { host.append(h("p", { class: "empty-note" }, "No GPS track (indoor or treadmill activity).")); return; }
  const width = Math.max(280, host.clientWidth || 600);
  const lat0 = points.reduce((a, p) => a + p[0], 0) / points.length, k = Math.cos((lat0 * Math.PI) / 180);
  const xy = points.map(([lat, lon]) => [lon * k, -lat]);
  const xs = xy.map((p) => p[0]), ys = xy.map((p) => p[1]);
  const minX = Math.min(...xs), minY = Math.min(...ys), spanX = Math.max(...xs) - minX || 1e-6, spanY = Math.max(...ys) - minY || 1e-6;
  const pad = 16, s = Math.min((width - 2 * pad) / spanX, (height - 2 * pad) / spanY);
  const ox = (width - spanX * s) / 2, oy = (height - spanY * s) / 2;
  const pts = xy.map(([x, y]) => [ox + (x - minX) * s, oy + (y - minY) * s]);
  const root = svg("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": "Route outline" });
  root.append(svg("path", { class: "route", d: linePath(pts) }));
  root.append(svg("circle", { class: "route-start", cx: pts[0][0], cy: pts[0][1], r: 6 }));
  root.append(svg("circle", { class: "route-end", cx: pts.at(-1)[0], cy: pts.at(-1)[1], r: 6 }));
  host.append(root);
}
