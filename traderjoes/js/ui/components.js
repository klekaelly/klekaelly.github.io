// Small building blocks shared by the pages: cards, tiles, tables, controls, messages, the CALC tag.

import { $, h } from "../core/dom.js";
import { makeSortable } from "./sort.js";

// Marks a value this dashboard computes, as opposed to one the Trader Joe's API returned.
export const CALC_TITLE = "Computed by this dashboard from the snapshot; not a field the website returns. See How it works.";
export const calc = () => h("span", { class: "calc-tag", title: CALC_TITLE, "aria-label": "computed by this dashboard" }, "CALC");

export function card(...children) { return h("section", { class: "card" }, children); }
export function cardHead(title, subtitle, ...right) {
  return h("div", { class: "card-head" },
    h("div", {}, h("h2", {}, title), subtitle ? h("p", { class: "muted small" }, subtitle) : null),
    right.length ? h("div", { class: "head-controls" }, right) : null);
}
export function chartBox() { return h("div", { class: "chart" }); }
export function tile(label, value, opts = {}) {
  return h("div", { class: `tile ${opts.cls || ""}`, title: opts.hint || null },
    h("span", { class: "label" }, label, opts.calc ? calc() : null),
    h("span", { class: "value" }, value),
    opts.sub ? h("span", { class: "sub" }, opts.sub) : null);
}
export function cell(text, sort, cls = "num") {
  return h("td", { class: cls, "data-sort": sort == null ? "" : sort }, text);
}
export function table(headers, rows, emptyText, sortKey) {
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
/**
 * Show a long table's first rows, with a "Show more" button for the next ones. Rows stay in the table (hidden),
 * so sorting by a column still covers all of them. Returns the button, to place after the table.
 */
export function showMore(box, pageRows = 100) {
  const rows = () => [...box.querySelectorAll("tbody tr.clickable")];
  const total = rows().length;
  let shown = pageRows;
  const more = h("button", { type: "button", class: "more-btn no-print" });
  const limit = () => {
    rows().forEach((tr, i) => { tr.hidden = i >= shown; });
    more.hidden = shown >= total;
    more.textContent = `Show ${Math.min(pageRows, total - shown)} more (${shown} of ${total} shown)`;
  };
  more.addEventListener("click", () => { shown += pageRows; limit(); });
  const t = box.querySelector("table");
  if (t) t.addEventListener("sorted", limit);
  limit();
  return more;
}
export function linkRow(cells, hash, title) {
  const tr = h("tr", { class: "clickable", tabindex: "0", title }, cells);
  tr.addEventListener("click", (e) => { if (!e.target.closest("a, button")) location.hash = hash; });
  tr.addEventListener("keydown", (e) => { if (e.key === "Enter") location.hash = hash; });
  return tr;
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
