// Small building blocks shared by the views: cards, tiles, tables, legends, controls, messages.

import { $, h } from "../core/dom.js";
import { makeSortable } from "./sort.js";

export const SPORT_CLS = { running: "c1", cycling: "c2", other: "c8" };
export const SPORT_NAME = { running: "Running", cycling: "Cycling", other: "Other" };

// Marks a number this dashboard computes (a model or derived metric), as opposed to one Garmin Connect provides.
export const CALC_TITLE = "Computed by this dashboard from your Garmin data; not a Garmin Connect metric. See How it works.";
export function calc() {
  return h("span", { class: "calc-tag", title: CALC_TITLE, role: "img", "aria-label": "worked out by this dashboard" });
}

export function card(...children) { return h("section", { class: "card" }, children); }
export function cardHead(title, subtitle, ...right) {
  return h("div", { class: "card-head" },
    h("div", {}, h("h2", {}, title), subtitle ? h("p", { class: "muted small" }, subtitle) : null),
    right.length ? h("div", { class: "head-controls" }, right) : null);
}
export function chartBox(cls = "") { return h("div", { class: `chart ${cls}` }); }
export function tile(label, value, opts = {}) {
  return h("div", { class: `tile ${opts.cls || ""}`, title: opts.hint || null },
    h("span", { class: "label" }, label, opts.calc ? calc() : null),
    h("span", { class: `value ${opts.valueCls || ""}` }, value),
    opts.sub ? h("span", { class: "sub" }, opts.sub) : null);
}
export function legend(items) {
  return h("div", { class: "legend" }, items.map(([cls, text]) => h("span", {}, h("i", { class: `swatch ${cls}` }), text)));
}
// headers: [label, class]; rows: <tr> elements. sortKey makes headers click-to-sort.
export function table(headers, rows, emptyText = "Nothing here yet.", sortKey) {
  const t = h("table");
  if (!rows.length) {
    t.append(h("tbody", {}, h("tr", {}, h("td", { class: "muted" }, emptyText))));
  } else {
    t.append(h("thead", {}, h("tr", {}, headers.map(([label, cls]) => h("th", { class: cls || "" }, label)))));
    t.append(h("tbody", {}, rows));
    if (sortKey) makeSortable(t, sortKey);
  }
  return h("div", { class: "table-wrap" }, t);
}
export function cell(text, sort, cls = "num") {
  return h("td", { class: cls, "data-sort": sort == null ? "" : sort }, text);
}
export function linkRow(cells, hash) {
  const tr = h("tr", { class: "clickable", tabindex: "0", title: "Open this activity" }, cells);
  tr.addEventListener("click", (e) => { if (!e.target.closest("a, button, input")) location.hash = hash; });
  tr.addEventListener("keydown", (e) => { if (e.key === "Enter") location.hash = hash; });
  return tr;
}
export function segmented(options, current, onChange, label) {
  const group = h("div", { class: "segmented", role: "group", "aria-label": label });
  for (const [value, text] of options) {
    group.append(h("button", { type: "button", "aria-pressed": String(value === current), onclick: () => { if (value !== current) onChange(value); } }, text));
  }
  return group;
}
export function control(labelText, element) {
  return h("label", { class: "control" }, h("span", { class: "control-label" }, labelText), element);
}
export function showMessage(text, isError = false) {
  const box = $("message");
  box.textContent = text;
  box.classList.toggle("error", isError);
  box.hidden = !text;
}
