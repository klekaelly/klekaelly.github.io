// Click-to-sort table headers. Cells sort by their data-sort value when they have one (amounts,
// dates, durations, paces: so formatted values sort correctly), otherwise by their text.
// Rows marked .group-row stay put; the rows between them are sorted within their group.
// The chosen order is remembered (per table key) while the dashboard is open.

import { h } from "../core/dom.js";

const NOT_SORTABLE = new Set([""]);
const state = { sorts: {} };   // chosen order per table, while the dashboard is open

function sortValue(cell) {
  if (!cell) return null;
  const raw = cell.dataset.sort;
  if (raw !== undefined) {
    if (raw === "") return null;
    const n = Number(raw);
    return Number.isNaN(n) ? raw.toLowerCase() : n;
  }
  const text = cell.textContent.trim();
  return text === "" || text === "—" ? null : text.toLowerCase();
}

function compare(a, b, dir) {
  if (a === null && b === null) return 0;
  if (a === null) return 1;   // missing values always last
  if (b === null) return -1;
  const result = typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b), undefined, { numeric: true });
  return dir === "asc" ? result : -result;
}

function sortRows(table, index, dir) {
  for (const body of table.tBodies) {
    const rows = [...body.rows];
    if (rows.length < 2) continue;
    const sorted = [], segment = [];
    const flush = () => {
      segment.map((row, i) => ({ row, i, v: sortValue(row.cells[index]) }))
        .sort((x, y) => compare(x.v, y.v, dir) || x.i - y.i)
        .forEach(({ row }) => sorted.push(row));
      segment.length = 0;
    };
    for (const row of rows) {
      if (row.classList.contains("group-row")) { flush(); sorted.push(row); } else segment.push(row);
    }
    flush();
    body.append(...sorted);
  }
  table.dispatchEvent(new Event("sorted"));   // lets a view re-apply anything that depends on row order
}

function headerLabel(th) {
  return th.textContent.replace(/[▲▼]/g, "").trim();
}

// Numbers start biggest-first, dates newest-first, text A→Z.
function firstDirection(table, index, th) {
  if (th.classList.contains("num")) return "desc";
  const sample = [...table.tBodies].flatMap((b) => [...b.rows]).map((r) => sortValue(r.cells[index])).find((v) => v !== null);
  return typeof sample === "number" || /^\d{4}-\d{2}/.test(String(sample)) ? "desc" : "asc";
}

function mark(table, label, dir) {
  for (const th of table.tHead ? table.tHead.rows[0].cells : []) {
    const arrow = th.querySelector(".sort-arrow");
    if (!arrow) continue;
    const active = headerLabel(th) === label;
    th.setAttribute("aria-sort", active ? (dir === "asc" ? "ascending" : "descending") : "none");
    arrow.textContent = active ? (dir === "asc" ? "▲" : "▼") : "";
  }
}

/**
 * Make a table's headers sortable.
 * key: remembers the order for this table across re-renders.
 * onSort(label, dir): sort somewhere else instead (e.g. on the server); `current` = {label, dir} shows the arrow.
 */
export function makeSortable(table, key, { onSort, current, only } = {}) {
  if (!table.tHead || !table.tHead.rows.length) return;
  const cells = [...table.tHead.rows[0].cells];
  cells.forEach((th, index) => {
    const label = headerLabel(th);
    if (NOT_SORTABLE.has(label) || (only && !only.includes(label))) return;
    const button = h("button", { type: "button", class: "sort-btn", title: `Sort by ${label}` }, ...th.childNodes, h("span", { class: "sort-arrow", "aria-hidden": "true" }));
    th.replaceChildren(button);
    th.setAttribute("aria-sort", "none");
    button.addEventListener("click", () => {
      const saved = onSort ? current : state.sorts[key];
      const dir = saved && saved.label === label ? (saved.dir === "asc" ? "desc" : "asc") : firstDirection(table, index, th);
      if (onSort) { onSort(label, dir); return; }
      state.sorts[key] = { label, dir };
      sortRows(table, index, dir);
      mark(table, label, dir);
    });
  });
  const saved = onSort ? current : state.sorts[key];
  if (saved) {
    const index = cells.findIndex((th) => headerLabel(th) === saved.label);
    if (index >= 0) {
      if (!onSort) sortRows(table, index, saved.dir);
      mark(table, saved.label, saved.dir);
    }
  }
}
