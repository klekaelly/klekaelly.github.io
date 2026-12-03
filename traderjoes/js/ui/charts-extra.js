// More dependency-free charts: a treemap, a strip plot (every product as a dot) and a heatmap table.
// Like charts.js: text is set with textContent, one scale per chart, hover tooltips and click-through.
// Colors for magnitude come from one sequential ramp (--seq-lo → --seq-hi), set through the style
// object (the page's security policy blocks inline style attributes).

import { h } from "../core/dom.js";
import { hideTip, showTip } from "./charts.js";

const SVG_NS = "http://www.w3.org/2000/svg";
function svg(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) node.setAttribute(k, v);
  return node;
}
function text(x, y, value, attrs = {}) {
  const t = svg("text", { x, y, ...attrs });
  t.textContent = value;
  return t;
}

/** A color on the sequential ramp, 0 = lightest, 1 = darkest. */
export const ramp = (t) => `color-mix(in oklab, var(--seq-hi) ${Math.round(Math.max(0, Math.min(1, t)) * 100)}%, var(--seq-lo))`;
/** Ink that reads on a ramp color. */
export const inkOn = (t) => (t > 0.55 ? "ramp-ink-light" : "ramp-ink-dark");

/** A legend for the ramp: "low ▭▭▭▭ high". */
export function rampLegend(lo, hi, label) {
  return h("div", { class: "legend ramp-legend" }, label ? h("span", {}, label) : null,
    h("span", { class: "muted" }, lo), h("span", { class: "ramp-bar", "aria-hidden": "true" }), h("span", { class: "muted" }, hi));
}

// ---------- treemap ----------
// Squarified layout: rows of rectangles kept close to square (Bruls, Huizing, van Wijk).
function squarify(items, x, y, w, hgt) {
  const total = items.reduce((a, i) => a + i.value, 0);
  if (!total || w <= 0 || hgt <= 0) return [];
  const scaled = [...items].sort((a, b) => b.value - a.value).map((i) => ({ item: i, area: (i.value / total) * w * hgt }));
  const out = [];
  const worst = (row, side) => {
    const s = row.reduce((a, r) => a + r.area, 0), max = Math.max(...row.map((r) => r.area)), min = Math.min(...row.map((r) => r.area));
    return Math.max((side * side * max) / (s * s), (s * s) / (side * side * min));
  };
  const place = (row) => {
    const s = row.reduce((a, r) => a + r.area, 0);
    if (w >= hgt) {                        // a column on the left
      const cw = s / hgt; let cy = y;
      for (const r of row) { const rh = r.area / cw; out.push({ ...r, x, y: cy, w: cw, h: rh }); cy += rh; }
      x += cw; w -= cw;
    } else {                               // a row along the top
      const rh = s / w; let cx = x;
      for (const r of row) { const rw = r.area / rh; out.push({ ...r, x: cx, y, w: rw, h: rh }); cx += rw; }
      y += rh; hgt -= rh;
    }
  };
  let row = [];
  for (const r of scaled) {
    const side = Math.min(w, hgt);
    if (!row.length || worst([...row, r], side) <= worst(row, side)) row.push(r);
    else { place(row); row = [r]; }
  }
  if (row.length) place(row);
  return out;
}

/**
 * Treemap of groups and their children: area = value, color = shade (0–1 on the ramp).
 * groups [{label, children: [{label, value, shade, ...}]}]; opts: tooltip(child) → [title, rows], onClick(child), height.
 */
export function treemap(host, groups, opts = {}) {
  host.replaceChildren();
  const width = Math.max(300, host.clientWidth || 700), height = opts.height || 380, gap = 2, head = 18;
  const root = svg("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": opts.label || "Treemap", class: "treemap" });
  const sections = squarify(groups.map((g) => ({ ...g, value: g.children.reduce((a, c) => a + c.value, 0) })), 0, 0, width, height);
  for (const s of sections) {
    const showHead = s.h > 60 && s.w > 70;
    if (showHead) root.append(text(s.x + 4, s.y + 13, s.item.label, { class: "tm-section" }));
    const top = s.y + (showHead ? head : gap);
    const cells = squarify(s.item.children, s.x + gap, top, s.w - gap * 2, s.y + s.h - top - gap);
    for (const c of cells) {
      const d = c.item, cw = Math.max(0, c.w - gap), ch = Math.max(0, c.h - gap);
      const g = svg("g", { class: `tm-cell${opts.onClick ? " clickable" : ""}`, tabindex: opts.onClick ? "0" : null, role: opts.onClick ? "button" : null,
        "aria-label": `${d.label}: ${d.value}` });
      const rect = svg("rect", { x: c.x, y: c.y, width: cw, height: ch, rx: 4 });
      rect.style.setProperty("fill", ramp(d.shade));
      g.append(rect);
      if (cw > 54 && ch > 30) {
        const ink = inkOn(d.shade);
        const name = d.label.length * 6.6 > cw - 10 ? d.label.slice(0, Math.max(3, Math.floor((cw - 10) / 6.6) - 1)) + "…" : d.label;
        g.append(text(c.x + 6, c.y + 16, name, { class: `tm-label ${ink}` }));
        if (ch > 44) g.append(text(c.x + 6, c.y + 31, d.sub ?? String(d.value), { class: `tm-sub ${ink}` }));
      }
      if (opts.tooltip) {
        g.addEventListener("pointermove", (e) => showTip(e, ...opts.tooltip(d)));
        g.addEventListener("pointerleave", hideTip);
      }
      if (opts.onClick) {
        g.addEventListener("click", () => { hideTip(); opts.onClick(d); });
        g.addEventListener("keydown", (e) => { if (e.key === "Enter") opts.onClick(d); });
      }
      root.append(g);
    }
  }
  host.append(root);
}

// ---------- strip plot ----------
/**
 * One row per group, every item a dot along a shared x axis, with the group's median marked.
 * rows [{label, items: [{x, ...}], median}]; hovering a row finds the nearest dot. opts: xFormat, tooltip(item, row), onClick(item).
 */
export function strip(host, rows, opts = {}) {
  host.replaceChildren();
  // On a narrow screen (a phone) each group's name sits above its dots, so the dots get the whole width
  const width = Math.max(300, host.clientWidth || 700), narrow = width < 480;
  const rowH = narrow ? 38 : 24, labelW = narrow ? 10 : opts.labelWidth || 180, dotsDown = narrow ? 7 : 0;
  const m = { top: 8, right: 16, bottom: 28 }, height = m.top + rows.length * rowH + m.bottom, plotW = width - labelW - m.right;
  const xs = rows.flatMap((r) => r.items.map((i) => i.x));
  const max = opts.max ?? Math.max(...xs, 1);
  const step = [1, 2, 5, 10, 20, 50].find((s) => max / s <= (narrow ? 6 : 8)) || 100;
  const hi = Math.ceil(max / step) * step;
  const xOf = (v) => labelW + (Math.min(v, hi) / hi) * plotW;
  const root = svg("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": opts.label || "Strip plot", class: "strip" });
  for (let v = 0; v <= hi + 1e-9; v += step) {
    root.append(svg("line", { class: v ? "grid" : "baseline", x1: xOf(v), x2: xOf(v), y1: m.top, y2: height - m.bottom }));
    root.append(text(xOf(v), height - 10, (opts.xFormat || String)(v), { "text-anchor": "middle" }));
  }
  const marker = svg("circle", { class: "strip-marker", r: 6, visibility: "hidden" });
  rows.forEach((row, k) => {
    const y = m.top + k * rowH + rowH / 2 + dotsDown;
    root.append(narrow ? text(labelW - 6, y - 15, row.label, { class: "bar-label" })
      : text(labelW - 10, y + 4, row.label, { "text-anchor": "end", class: "bar-label" }));
    const sorted = [...row.items].sort((a, b) => a.x - b.x);
    for (const item of sorted) {
      // a stable vertical jitter per item, so dots at the same price don't hide each other
      const jitter = ((parseInt(String(item.sku || "0").slice(-3), 10) || 0) % 11 - 5) * 1.3;
      item._y = y + jitter;
      root.append(svg("circle", { class: "strip-dot", cx: xOf(item.x), cy: item._y, r: 3.2 }));
    }
    if (row.median != null) root.append(svg("line", { class: "strip-median", x1: xOf(row.median), x2: xOf(row.median), y1: y - 9, y2: y + 9 }));
    const hit = svg("rect", { class: `hit${opts.onClick ? " clickable" : ""}`, x: labelW, y: y - rowH / 2 - dotsDown, width: plotW, height: rowH });
    const nearest = (e) => {
      const box = root.getBoundingClientRect(), x = ((e.clientX - box.left) / box.width) * width;
      let best = null, bestD = Infinity;
      for (const item of sorted) { const d = Math.abs(xOf(item.x) - x); if (d < bestD) { best = item; bestD = d; } }
      return best;
    };
    hit.addEventListener("pointermove", (e) => {
      const item = nearest(e);
      if (!item) return;
      marker.setAttribute("cx", xOf(item.x)); marker.setAttribute("cy", item._y); marker.setAttribute("visibility", "visible");
      if (opts.tooltip) showTip(e, ...opts.tooltip(item, row));
    });
    hit.addEventListener("pointerleave", (e) => { if (hideTip(e) !== false) marker.setAttribute("visibility", "hidden"); });
    if (opts.onClick) hit.addEventListener("click", (e) => { const item = nearest(e); if (item) { hideTip(); opts.onClick(item); } });
    root.append(hit);
  });
  root.append(marker);
  host.append(root);
}

// ---------- heatmap ----------
/**
 * A table of colored cells: rows × columns, each cell a share (0–1) shown as a percentage.
 * cell(row, col) → {share, count, total} or null; opts: rowLabel(row), rowSub(row), tooltip(row, col, cell), onClick(row, col), max.
 */
export function heatmap(rows, cols, cell, opts = {}) {
  const cells = rows.map((r) => cols.map((c) => cell(r, c)));
  const max = opts.max ?? Math.max(0.0001, ...cells.flat().filter(Boolean).map((x) => x.share));
  return h("div", { class: "table-wrap" }, h("table", { class: "heatmap" },
    h("thead", {}, h("tr", {}, h("th", { class: "sticky" }), cols.map((c) => h("th", { class: "col small" }, c)))),
    h("tbody", {}, rows.map((r, i) => h("tr", {},
      h("th", { class: "sticky row-head small" }, opts.rowLabel ? opts.rowLabel(r) : String(r), opts.rowSub ? h("span", { class: "sub muted" }, ` ${opts.rowSub(r)}`) : null),
      cols.map((c, j) => {
        const x = cells[i][j];
        if (!x) return h("td", { class: "cell" }, h("span", { class: "muted small heat-none" }, "—"));
        const t = x.share / max;
        const b = h("button", { type: "button", class: `heat ${x.count ? inkOn(t) : "heat-zero"}`, "aria-label": `${opts.rowLabel ? opts.rowLabel(r) : r}, ${c}: ${Math.round(x.share * 100)}%`,
          style: x.count ? { background: ramp(t) } : null }, x.count ? `${Math.round(x.share * 100)}%` : "");
        if (opts.tooltip) {
          b.addEventListener("pointermove", (e) => showTip(e, ...opts.tooltip(r, c, x)));
          b.addEventListener("pointerleave", hideTip);
        }
        if (opts.onClick) b.addEventListener("click", () => { hideTip(); opts.onClick(r, c); });
        return h("td", { class: "cell" }, b);
      }))))));
}
