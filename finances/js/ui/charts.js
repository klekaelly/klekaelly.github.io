// Small dependency-free SVG/HTML charts. All text is set with textContent, so names from YNAB are never parsed as HTML.
// Colors come from CSS classes (css/charts.css); nothing here sets a color directly.

import { h } from "../core/dom.js";

const SVG_NS = "http://www.w3.org/2000/svg";
let fmt = (n) => String(n);
let compact = (n) => String(n);
// Money axes pick round numbers in the unit being shown (dollars, or hours of work).
let unitFactor = 1;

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
export function showTip(event, title, rows) {
  tip.replaceChildren(h("strong", {}, title));
  for (const [swatch, label, value] of rows) {
    tip.append(h("div", { class: "row" },
      h("span", {}, swatch ? h("i", { class: `swatch ${swatch}` }) : null, label),
      h("b", {}, value)));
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
function hideTip(event) {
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
  if (!e.target.closest(".chart, .heatmap, .stack")) return;
  e.target.dispatchEvent(new PointerEvent("pointermove", { clientX: e.clientX, clientY: e.clientY, pointerType: e.pointerType || "touch", bubbles: true }));
});
addEventListener("scroll", () => { if (touchTip) hideTip(); }, { passive: true });

function niceStep(span, ticks = 4) {
  const raw = span / ticks, exp = Math.pow(10, Math.floor(Math.log10(raw || 1)));
  for (const s of [1, 2, 2.5, 5, 10]) if (s * exp >= raw) return s * exp;
  return 10 * exp;
}
function scale(values, includeZero = true, factor = 1) {
  const finite = values.filter((v) => v != null && isFinite(v)).map((v) => v / factor);
  let lo = Math.min(...finite, includeZero ? 0 : Infinity), hi = Math.max(...finite, includeZero ? 0 : -Infinity);
  if (!finite.length) { lo = 0; hi = 1; }
  if (lo === hi) { hi = lo + 1; }
  const step = niceStep(hi - lo);
  lo = Math.floor(lo / step) * step;
  hi = Math.ceil(hi / step) * step;
  const ticks = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Math.round(v * 100) / 100 * factor);
  return { lo: lo * factor, hi: hi * factor, ticks };
}

// Rounded data-end, square at the baseline (works for bars going up or down).
function columnPath(x, y0, y1, w, r) {
  const up = y1 < y0, hgt = Math.abs(y0 - y1);
  r = Math.min(r, w / 2, hgt);
  if (hgt < 0.5) return "";
  if (up) return `M${x},${y0}V${y1 + r}Q${x},${y1} ${x + r},${y1}H${x + w - r}Q${x + w},${y1} ${x + w},${y1 + r}V${y0}Z`;
  return `M${x},${y0}V${y1 - r}Q${x},${y1} ${x + r},${y1}H${x + w - r}Q${x + w},${y1} ${x + w},${y1 - r}V${y0}Z`;
}
function barPath(x, y, w, hgt, r) {
  r = Math.min(r, hgt / 2, w);
  return `M${x},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + hgt - r}Q${x + w},${y + hgt} ${x + w - r},${y + hgt}H${x}Z`;
}

function frame(host) {
  host.replaceChildren();
  return Math.max(300, host.clientWidth || 700);
}
function yAxis(root, sc, yOf, m, width, format = compact) {
  for (const v of sc.ticks) {
    const y = yOf(v);
    root.append(svg("line", { class: v === 0 ? "baseline" : "grid", x1: m.left, x2: width - m.right, y1: y, y2: y }));
    root.append(text(m.left - 8, y + 4, format(v), { "text-anchor": "end" }));
  }
}
function xLabels(root, labels, xOf, y, width) {
  const every = Math.ceil(labels.length / Math.max(2, Math.floor(width / 56)));
  labels.forEach((label, i) => {
    if (i % every === 0 || i === labels.length - 1 && labels.length <= 14) root.append(text(xOf(i), y, label, { "text-anchor": "middle" }));
  });
}
// A dashed reference line (an average, a whole-period rate). Its value is named in the chart's legend
// rather than written on the line, where it would sit on top of the latest data.
function refLineMark(root, ref, yOf, m, width) {
  const y = yOf(ref.value);
  root.append(svg("line", { class: "ref", x1: m.left, x2: width - m.right, y1: y, y2: y, "pointer-events": "none" }));
}

/**
 * Columns by month.
 * series: [{ cls, values }] side by side. A series may instead carry `parts` ([{ cls, values }]) to draw one
 *   stacked column, and `projected` (same length, mostly null) to outline where an unfinished month is heading.
 * targets: { values }  a short ink bar across each column (e.g. what was assigned that month).
 * refLine: { value }  dashed line across the whole chart.
 */
export function columns(host, opts) {
  const { labels, series, targets, refLine, onClick, tooltip, height = 260, classFor } = opts;
  const width = frame(host);
  const m = { top: 14, right: 10, bottom: 26, left: 58 };
  const stackTotals = (s, sign) => labels.map((_, i) => s.parts.reduce((a, p) => a + (Math.sign(p.values[i] || 0) === sign ? p.values[i] : 0), 0));
  const all = series.flatMap((s) => (s.parts ? [...stackTotals(s, 1), ...stackTotals(s, -1)] : [...s.values, ...(s.projected || [])]))
    .concat(targets ? targets.values : [], refLine ? [refLine.value] : []);
  const sc = scale(all, true, unitFactor);
  const plotH = height - m.top - m.bottom, plotW = width - m.left - m.right;
  const yOf = (v) => m.top + plotH - ((v - sc.lo) / (sc.hi - sc.lo)) * plotH;
  const band = plotW / labels.length;
  const n = series.length;
  const barW = Math.max(3, Math.min(n === 1 ? 30 : 22, (band - 8) / n - 2));
  const groupW = n * barW + (n - 1) * 2;
  const xOf = (i) => m.left + band * i + band / 2;
  const root = svg("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": opts.label || "Column chart" });
  yAxis(root, sc, yOf, m, width);

  labels.forEach((_, i) => {
    const hit = svg("rect", { class: "hit" + (onClick ? " clickable" : ""), x: m.left + band * i, y: m.top, width: band, height: plotH, rx: 2 });
    root.append(hit);
    series.forEach((s, k) => {
      const x = xOf(i) - groupW / 2 + k * (barW + 2);
      if (s.parts) {
        for (const sign of [1, -1]) {
          const segs = s.parts.filter((p) => Math.sign(p.values[i] || 0) === sign);
          let base = 0;
          segs.forEach((p, si) => {
            const v = p.values[i], end = base + v, outer = si === segs.length - 1;
            const y0 = yOf(base), y1 = yOf(end);
            // 2px gap between stacked segments; only the outer end is rounded.
            const gap = si > 0 ? 2 * sign : 0;
            const d = outer ? columnPath(x, y0 - gap, y1, barW, 4)
              : `M${x},${y0 - gap}V${y1}H${x + barW}V${y0 - gap}Z`;
            if (Math.abs(y1 - (y0 - gap)) >= 0.5) root.append(svg("path", { class: p.cls, d, "pointer-events": "none" }));
            base = end;
          });
        }
        return;
      }
      const v = s.values[i] || 0;
      if (v) root.append(svg("path", { class: classFor ? classFor(v, s) : s.cls, d: columnPath(x, yOf(0), yOf(v), barW, 4), "pointer-events": "none" }));
      const ahead = s.projected ? s.projected[i] : null;
      if (ahead != null && ahead > v && yOf(v) - yOf(ahead) > 3) {
        // from the top of the real column (2px gap) up to the projection, outline only
        root.append(svg("path", { class: `ghost ${s.cls}`, d: columnPath(x + 0.75, yOf(v) - 2, yOf(ahead), barW - 1.5, 4), "pointer-events": "none" }));
      }
    });
    const target = targets ? targets.values[i] : null;
    if (target) {
      const half = groupW / 2 + 5, y = yOf(target);
      root.append(svg("line", { class: "target", x1: xOf(i) - half, x2: xOf(i) + half, y1: y, y2: y, "pointer-events": "none" }));
    }
    if (tooltip) {
      hit.addEventListener("pointermove", (e) => showTip(e, ...tooltip(i)));
      hit.addEventListener("pointerleave", hideTip);
    }
    if (onClick) hit.addEventListener("click", () => { hideTip(); onClick(i); });
  });
  if (refLine) refLineMark(root, refLine, yOf, m, width);
  xLabels(root, labels, xOf, height - 8, width);
  host.append(root);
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

/**
 * Lines over time.
 * series: [{ cls, values, endDot, style, endLabel }]
 *   style: "dash" (a projection) or "thin" (background detail behind a smoothed line)
 *   endLabel: [name, value] written at the line's last point, so the reader needn't look up the legend
 *   fill: a class to shade under this one series too (e.g. "bills-fill"), drawn over the first series' area
 * area: shade under the first series (only when the axis starts at zero).
 * refLine: { value }.
 */
export function lines(host, opts) {
  const { labels, series, tooltip, markers = [], area = false, height = 240, includeZero = true, onClick, refLine } = opts;
  const width = frame(host);
  // End labels need room on the right; on a narrow screen the legend does that job instead.
  const labelled = width >= 460 ? series.filter((s) => s.endLabel) : [];
  const labelW = labelled.length ? Math.max(...labelled.map((s) => (s.endLabel[0].length + s.endLabel[1].length + 1) * 6.1)) + 12 : 0;
  const m = { top: 14, right: 14 + labelW, bottom: 26, left: 62 };
  // A custom yFormat means the axis isn't money (e.g. a percentage), so no unit conversion.
  const sc = scale(series.flatMap((s) => s.values).concat(refLine ? [refLine.value] : []), includeZero, opts.yFormat ? 1 : unitFactor);
  const plotH = height - m.top - m.bottom, plotW = width - m.left - m.right;
  const yOf = (v) => m.top + plotH - ((v - sc.lo) / (sc.hi - sc.lo)) * plotH;
  const xOf = (i) => m.left + (labels.length === 1 ? plotW / 2 : (plotW * i) / (labels.length - 1));
  const root = svg("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": opts.label || "Line chart" });
  yAxis(root, sc, yOf, m, width, opts.yFormat || compact);
  if (refLine) refLineMark(root, refLine, yOf, m, width);

  const ends = [];
  series.forEach((s) => {
    const pts = s.values.map((v, i) => (v == null ? null : [xOf(i), yOf(v)]));
    // Shade only when the axis starts at zero: an area filled down to a non-zero floor
    // makes changes look far bigger than they are.
    if (((area && s === series[0]) || s.fill) && sc.lo <= 0) {
      const valid = pts.filter(Boolean);
      if (valid.length > 1) {
        const base = yOf(0);
        root.append(svg("path", { class: `area ${s.fill || s.cls}`, d: `${linePath(valid)}L${valid[valid.length - 1][0]},${base}L${valid[0][0]},${base}Z` }));
      }
    }
    root.append(svg("path", { class: `line ${s.cls} ${s.style || ""}`, d: linePath(pts) }));
    const last = [...pts].reverse().find(Boolean);
    if (last && s.endDot !== false && !s.style) root.append(svg("circle", { class: `dot ${s.cls}`, cx: last[0], cy: last[1], r: 4 }));
    if (last && labelled.includes(s)) ends.push({ x: last[0], y: last[1], label: s.endLabel });
  });
  // Keep end labels from sitting on top of each other.
  ends.sort((a, b) => a.y - b.y);
  for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 14) ends[i].y = ends[i - 1].y + 14;
  for (const e of ends) {
    const t = text(e.x + 9, e.y + 4, `${e.label[0]} `, { class: "end-label" });
    const value = svg("tspan", { class: "end-value" });
    value.textContent = e.label[1];
    t.append(value);
    root.append(t);
  }
  for (const mk of markers) {
    const s0 = series[0].values[mk.index];
    if (s0 == null) continue;
    root.append(svg("circle", { class: "marker", cx: xOf(mk.index), cy: yOf(s0), r: 5 }));
  }
  xLabels(root, labels, xOf, height - 8, width);

  const cross = svg("line", { class: "crosshair", y1: m.top, y2: m.top + plotH, x1: 0, x2: 0, visibility: "hidden" });
  const dots = series.map((s) => svg("circle", { class: `dot ${s.cls}`, r: 4, visibility: "hidden" }));
  root.append(cross, ...dots);
  const hit = svg("rect", { class: "hit" + (onClick ? " clickable" : ""), x: m.left - 6, y: m.top, width: plotW + 12, height: plotH });
  root.append(hit);
  const indexAt = (e) => {
    const box = root.getBoundingClientRect();
    const x = ((e.clientX - box.left) / box.width) * width;
    return Math.max(0, Math.min(labels.length - 1, Math.round(((x - m.left) / plotW) * (labels.length - 1))));
  };
  hit.addEventListener("pointermove", (e) => {
    const i = indexAt(e);
    cross.setAttribute("x1", xOf(i)); cross.setAttribute("x2", xOf(i)); cross.setAttribute("visibility", "visible");
    series.forEach((s, k) => {
      const v = s.values[i];
      if (v == null) { dots[k].setAttribute("visibility", "hidden"); return; }
      dots[k].setAttribute("cx", xOf(i)); dots[k].setAttribute("cy", yOf(v)); dots[k].setAttribute("visibility", "visible");
    });
    if (tooltip) showTip(e, ...tooltip(i));
  });
  hit.addEventListener("pointerleave", (e) => {
    if (hideTip(e) === false) return;   // a finger lifted: the tooltip and its marker stay (see hideTip)
    cross.setAttribute("visibility", "hidden");
    dots.forEach((d) => d.setAttribute("visibility", "hidden"));
  });
  if (onClick) hit.addEventListener("click", (e) => { hideTip(); onClick(indexAt(e)); });
  host.append(root);
}

export function bars(host, rows, opts = {}) {
  host.replaceChildren();
  if (!rows.length) { host.append(h("p", { class: "empty-note" }, opts.empty || "Nothing to show.")); return; }
  const width = Math.max(300, host.clientWidth || 500);
  const rowH = 28, labelW = Math.min(180, width * 0.38), valueW = 64;
  const height = rows.length * rowH + 4, plotW = width - labelW - valueW;
  const max = Math.max(...rows.map((r) => r.value), 1);
  const root = svg("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": opts.label || "Bar chart" });
  const maxChars = Math.floor(labelW / 6.3);
  rows.forEach((r, i) => {
    const y = i * rowH + 4, barH = 16, w = Math.max(2, (Math.max(0, r.value) / max) * plotW);
    const hit = svg("rect", { class: "hit" + (opts.onClick ? " clickable" : ""), x: 0, y: y - 4, width, height: rowH, rx: 2 });
    root.append(hit);
    root.append(text(labelW - 10, y + 12, r.label.length > maxChars ? r.label.slice(0, maxChars - 1) + "…" : r.label, { "text-anchor": "end", class: "bar-label" }));
    root.append(svg("path", { class: r.cls || "s1", d: barPath(labelW, y, w, barH, 4), "pointer-events": "none" }));
    root.append(text(labelW + w + 6, y + 12, compact(r.value), { class: "bar-label" }));
    hit.addEventListener("pointermove", (e) => showTip(e, r.label, r.tip || [[null, r.sub || "", fmt(r.value)]]));
    hit.addEventListener("pointerleave", hideTip);
    if (opts.onClick) hit.addEventListener("click", () => { hideTip(); opts.onClick(r); });
  });
  host.append(root);
}

// ---------------------------------------------------------------- heatmap

const HEAT_STEPS = 6;
// A round-looking number near x (two significant digits), so the color key reads "$350", not "$344.17".
function roundish(x) {
  if (x <= 0) return 0;
  const mag = Math.pow(10, Math.floor(Math.log10(x)) - 1);
  return Math.round(x / mag) * mag;
}
// Upper bounds of the first five shades. Spaced by squares (1, 4, 9, 16, 25 thirty-sixths of the top
// value), so small amounts get their own shades instead of all landing in the lightest one.
function heatBounds(max) {
  const bounds = [];
  for (let k = 1; k < HEAT_STEPS; k++) {
    const b = roundish((max * (k / HEAT_STEPS) ** 2) / unitFactor) * unitFactor;  // round in the unit shown ($ or hours)
    bounds.push(Math.max(b, (bounds[bounds.length - 1] || 0) + 0.01));
  }
  return bounds;
}
const shadeOf = (v, bounds) => (v <= 0 ? 0 : 1 + bounds.filter((b) => v > b).length);

export function heatmap(host, opts) {
  const { cols, rows, perRow, onRow, onCell, cellTip, footer, extraCols = [], partial = [] } = opts;
  host.replaceChildren();
  if (!rows.length) { host.append(h("p", { class: "empty-note" }, "No spending in this range.")); return; }
  const globalBounds = heatBounds(Math.max(...rows.flatMap((r) => r.values), 1));
  const part = (i) => (partial[i] ? " partial" : "");

  // The key: what each shade means in money (whole-table scale), or low-to-high (each row on its own scale).
  const steps = h("span", { class: "steps" });
  if (perRow) {
    steps.append(h("span", {}, "less"), ...Array.from({ length: HEAT_STEPS }, (_, k) => h("i", { class: `q${k + 1}` })), h("span", {}, "each row's biggest month"));
  } else {
    steps.append(h("i", {}), h("span", {}, compact(0)));
    globalBounds.forEach((b, k) => steps.append(h("i", { class: `q${k + 1}` }), h("span", {}, compact(b))));
    steps.append(h("i", { class: `q${HEAT_STEPS}` }), h("span", {}, "and up"));
  }
  const key = h("div", { class: "heat-key" }, h("span", {}, opts.keyLabel || "Spent in a month:"), steps,
    partial.some(Boolean) ? h("span", { class: "note" }, "* month in progress") : null);

  const table = h("table", { class: "heatmap" });
  table.append(h("thead", {}, h("tr", {},
    h("th", { class: "sticky" }, opts.firstHeader || "Category"),
    cols.map((c, i) => h("th", { class: "num col" + part(i) }, c + (partial[i] ? "*" : ""))),
    extraCols.map((c) => h("th", { class: "num", "data-hint": c.hint, tabindex: c.hint ? "0" : null }, c.header)))));
  const body = h("tbody");
  rows.forEach((r, ri) => {
    const bounds = perRow ? heatBounds(Math.max(...r.values, 1)) : globalBounds;
    const tr = h("tr", {},
      h("th", { class: "sticky row-head", scope: "row" },
        onRow ? h("button", { type: "button", class: "link", onclick: () => onRow(r) }, r.label) : r.label,
        r.sub ? h("span", { class: "sub" }, r.sub) : null));
    r.values.forEach((v, ci) => {
      const shade = shadeOf(v, bounds);
      const cell = h("td", { class: "cell" + part(ci), "data-sort": v });
      const btn = h("button", { type: "button", class: shade ? `q${shade}` : null, "aria-label": `${r.label}, ${cols[ci]}: ${fmt(v)}`, onclick: () => onCell && onCell(r, ci) });
      btn.addEventListener("pointermove", (e) => cellTip && showTip(e, ...cellTip(r, ci)));
      btn.addEventListener("pointerleave", hideTip);
      cell.append(btn);
      tr.append(cell);
    });
    extraCols.forEach((c) => tr.append(c.cell(r, ri)));
    body.append(tr);
  });
  table.append(body);
  if (footer) table.append(h("tfoot", {}, footer));
  host.append(key, h("div", { class: "table-wrap heatmap-wrap" }, table));
}

// One horizontal bar split into shares of a total (the planner's "where the income goes").
export function stack(host, segments, total, opts = {}) {
  host.replaceChildren();
  const sum = segments.reduce((a, s) => a + Math.max(0, s.value), 0);
  const scaleTo = Math.max(total, sum, 1);
  const bar = h("div", { class: "stack" });
  segments.forEach((s) => {
    if (s.value <= 0) return;
    const seg = h("div", { class: `seg ${s.cls}` });
    seg.style.width = `${(s.value / scaleTo) * 100}%`;
    seg.addEventListener("pointermove", (e) => showTip(e, s.label, [[s.cls, "Planned", fmt(s.value)], [null, "Share of income", total > 0 ? `${Math.round((s.value / total) * 100)}%` : "—"]]));
    seg.addEventListener("pointerleave", hideTip);
    bar.append(seg);
  });
  if (total > sum) {
    const free = h("div", { class: "seg free" });
    free.style.width = `${((total - sum) / scaleTo) * 100}%`;
    free.addEventListener("pointermove", (e) => showTip(e, opts.freeLabel || "Unplanned", [[null, "", fmt(total - sum)]]));
    free.addEventListener("pointerleave", hideTip);
    bar.append(free);
  }
  const wrap = h("div", { class: "stack-wrap" }, bar);
  if (total > 0 && sum > total) {
    const mark = h("div", { class: "stack-limit", title: "Expected income" });
    mark.style.left = `${(total / scaleTo) * 100}%`;
    wrap.append(mark);
  }
  host.append(wrap, h("div", { class: "legend wrap-legend" },
    segments.filter((s) => s.value > 0).map((s) => h("span", {}, h("i", { class: `swatch ${s.cls}` }), s.label)),
    total > sum ? h("span", {}, h("i", { class: "swatch free" }), opts.freeLabel || "Unplanned") : null));
}

export function setFormat(full, short) { fmt = full; compact = short; }
export function setUnitFactor(f) { unitFactor = f > 0 ? f : 1; }
