// Small building blocks shared by the views: tables, tiles, cards, controls, messages.

import { $, h } from "../core/dom.js";
import { fmt, workLabel } from "../core/format.js";
import { makeSortable } from "./sort.js";

export function amountCell(n, extraClass = "") {
  return h("td", { class: `num ${n < 0 ? "neg" : ""} ${extraClass}`, "data-sort": n == null ? "" : n }, fmt(n));
}
// sortKey: make the headers click-to-sort (see ui/sort.js), remembering the order under that key.
export function fillTable(table, headers, rows, emptyText, sortKey) {
  table.replaceChildren();
  if (!rows.length) {
    table.append(h("tbody", {}, h("tr", {}, h("td", { class: "muted" }, emptyText))));
    return;
  }
  table.append(h("thead", {}, h("tr", {}, headers.map(([label, cls, hint]) =>
    h("th", { class: cls, "data-hint": hint, tabindex: hint ? "0" : null }, label)))));
  table.append(h("tbody", {}, rows));
  if (sortKey) makeSortable(table, sortKey);
}
export function clickRow(cells, onClick, title) {
  const tr = h("tr", { class: "clickable", tabindex: "0", title }, cells);
  tr.addEventListener("click", (e) => { if (!e.target.closest("button, a, input")) onClick(); });
  tr.addEventListener("keydown", (e) => { if (e.key === "Enter") onClick(); });
  return tr;
}
export function segmented(options, current, onChange, label) {
  const group = h("div", { class: "segmented", role: "group", "aria-label": label });
  for (const [value, text] of options) {
    group.append(h("button", {
      type: "button", "aria-pressed": String(value === current),
      onclick: () => { if (value !== current) onChange(value); },
    }, text));
  }
  return group;
}
export function control(labelText, element) {
  return h("label", { class: "control" }, h("span", { class: "control-label" }, labelText), element);
}
export function tile(label, value, opts = {}) {
  const work = opts.amount != null ? workLabel(opts.amount) : "";
  return h("div", { class: `tile ${opts.cls || ""}`, "data-hint": opts.hint, tabindex: opts.hint ? "0" : null },
    h("span", { class: "label" }, label),
    h("span", { class: `value ${opts.valueCls || ""}` }, value),
    work ? h("span", { class: "sub work" }, work) : null,
    opts.sub ? h("span", { class: "sub" }, opts.sub) : null);
}
// Sets an amount in an existing tile/summary element, plus its work-time label.
export function setAmount(el, n, format = fmt) {
  el.textContent = format(n);
  const holder = el.parentElement;
  let work = holder.querySelector(":scope > .work");
  if (!work) { work = h("span", { class: "sub work" }); el.after(work); }
  work.textContent = workLabel(n);
  work.hidden = !work.textContent;
}
export function card(...children) { return h("section", { class: "card" }, children); }
export function cardHead(title, subtitle, ...right) {
  return h("div", { class: "card-head" },
    h("div", {}, h("h2", {}, title), subtitle ? h("p", { class: "muted small" }, subtitle) : null),
    right.length ? h("div", { class: "head-controls" }, right) : null);
}
// A tag (YNAB flag) keeps one color everywhere: its place in meta.tags (sorted by name) picks c2-c7.
// c1 is left for spending without a tag, which sits next to them in stacked columns.
export function tagClass(color, tags) {
  const i = tags.findIndex((t) => t.color === color);
  return `c${2 + (i < 0 ? 6 : Math.min(i, 5))}`;
}

export function legend(items) {
  return h("div", { class: "legend" }, items.map(([cls, text]) => h("span", {}, h("i", { class: `swatch ${cls}` }), text)));
}
// "Updated 3:12 PM" next to a Refresh button.
export function markUpdated(id) {
  $(id).textContent = `Updated ${new Date().toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
}

// Disables a button while `work` runs, so a double click doesn't start two refreshes.
export async function whileBusy(button, work) {
  const label = button.textContent;
  button.disabled = true;
  button.textContent = "Refreshing…";
  try { await work(); } finally { button.disabled = false; button.textContent = label; }
}

export function showMessage(text, isError = false) {
  const box = $("message");
  box.textContent = text;
  box.classList.toggle("error", isError);
  box.hidden = !text;
}
