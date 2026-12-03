// Table & charts: Overview (snapshots, totals, popularity and price, arrivals by week) and All products
// (every product in a searchable, sortable table). The other sub-pages are in store.js.

import { debounce, h } from "../core/dom.js";
import { search as fuzzySearch } from "../core/search.js";
import { day, num, price, shortDay, title } from "../core/format.js";
import { columns, scatter } from "../ui/charts.js";
import { weeklyCard } from "../features/weekly.js";
import { calc, card, cardHead, cell, chartBox, control, linkRow, showMore, table, tile } from "../ui/components.js";

let query = "";
const PAGE_ROWS = 100;   // rows shown at first; search and sorting still cover every product

const SOURCE = { har: "from your browsing", notebook: "from the old project", api: "from the website" };

export function snapshotNote(s) {
  return h("div", { class: "snapshot-list" }, s.snapshots.map((snap) => h("div", { class: "snapshot-note small" },
    h("strong", {}, `${day(snap.captured)}`), ` ${SOURCE[snap.source] || ""} · store ${snap.store_code || "not stated"} · ${snap.items} products`,
    snap.operations && snap.operations.length ? h("span", { class: "muted", title: snap.operations.join(", ") },
      ` · ${snap.operations.length} quer${snap.operations.length === 1 ? "y" : "ies"}`) : null,
    snap.variables && snap.variables.newProduct === "1" ? " · new products only" : "",
    pagesBadge(snap))));
}

// How much of its biggest paged query a snapshot holds, e.g. "all 19 pages" or "partial: 1 of 2 pages"
function pagesBadge(snap) {
  const total = snap.page_info && snap.page_info.total_pages;
  if (!total) return null;
  const got = (snap.pages && snap.pages.length) || 1;
  if (snap.complete) return total > 1 ? h("span", { class: "badge yes", title: "every page of this query was saved" }, ` all ${total} pages`) : null;
  return h("span", { class: "badge warn", title: `${got} of ${total} pages of this query were saved` }, ` partial: ${got} of ${total} pages`);
}

// "$0.69/oz"; small amounts get a third decimal ("$0.031/fl oz") so they still compare
export const unitPrice = (p) => (p.unit_price == null ? "—"
  : `${p.unit_price < 0.1 ? `$${p.unit_price.toFixed(3)}` : price(p.unit_price)}/${p.unit}`);

function productRows(rows) {
  return rows.map((p) => linkRow([
    h("td", { class: "wrap" }, title(p.name)),
    cell(p.aisle || p.section || "—", p.aisle || p.section, "wrap small"),
    cell(price(p.price), p.price),
    cell(unitPrice(p), p.unit_price == null ? null : `${p.unit}|${String(p.unit_price.toFixed(4)).padStart(10, "0")}`),
    cell(day(p.published), p.published, ""),
    cell(p.days_listed == null ? "—" : `${p.days_listed} d`, p.days_listed),
    cell(p.label || "", p.label, "small"),
    cell(p.current ? "" : "older", p.current ? "" : "older", "small muted"),
    cell(p.sku, p.sku, "mono"),
  ], `#product/${encodeURIComponent(p.sku)}`, "Open this product"));
}

export function allProducts(view, d) {
  const all = d.products;
  const tableBox = h("div");
  const search = h("input", { type: "search", placeholder: "Name, SKU or aisle (typos are fine)", value: query });
  const draw = () => {
    const q = query.trim();
    const found = q ? fuzzySearch(all, q) : null;   // fuzzy, best match first (core/search.js)
    const rows = found ? found.products : all;
    const box = table([["Product"], ["Aisle"], ["Price", "num"], [["Unit price", calc()], "num"],
      ["First published"], [["Listed", calc()], "num"], ["Label"], ["Seen"], ["SKU"]],
    productRows(rows), "No products match.", "products");
    tableBox.replaceChildren(h("p", { class: "muted small" }, `${rows.length} of ${all.length} products`,
      found && rows.length && !found.exact ? ` · no exact matches for “${q}”: showing close matches, best first` : found ? " · best match first" : ""), box, showMore(box, PAGE_ROWS));
  };
  search.addEventListener("input", debounce(() => { query = search.value; draw(); }, 200));
  view.append(card(cardHead("All products", "\"older\" = no longer listed on the website. Unit prices compare within a kind (oz, fl oz, each).",
    control("Search", search)), tableBox));
  draw();
}

export async function overview(view, d) {
  const s = d.summary, all = d.products;
  const top = all[0];
  const scatterHost = chartBox(), weeksHost = chartBox();
  view.append(
    await weeklyCard(),
    card(cardHead("Snapshots", "Saved responses of the website's GraphQL API. This dashboard never contacts Trader Joe's itself."),
      snapshotNote(s), d.problems.length ? h("p", { class: "warn-text small" }, `Couldn't read: ${d.problems.join("; ")}`) : "",
      ),

    h("div", { class: "tiles" },
      tile("Products", String(s.products), { sub: `store ${[...new Set(s.snapshots.flatMap((x) => (x.store_code || "").split(", ")).filter(Boolean))].sort().join(", ")}` }),
      tile("Most popular", top ? title(top.name) : "—", { sub: top ? `score ${num(top.popularity_score)}` : "" }),
      tile("Median price", price(s.price && s.price.median), { calc: true, sub: s.price ? `${price(s.price.min)} to ${price(s.price.max)}` : "" }),
      tile("First published", s.published ? `${shortDay(s.published.first)} – ${shortDay(s.published.last)}` : "—", { sub: "range in the snapshot" })),
    h("div", { class: "grid-2" },
      card(cardHead("Popularity and price", "Each dot is a product; higher = more popular (the website's score). Click to open."), scatterHost),
      card(cardHead("When products first appeared", "Products by the week they were first published"), weeksHost)));
  scatter(scatterHost, {
    label: "Popularity by price", points: all.filter((p) => p.price != null && p.popularity_score != null)
      .map((p) => ({ ...p, x: p.price, y: p.popularity_score, cls: p === top ? "c4" : "c1" })),
    xFormat: (v) => `$${v.toFixed(v < 10 ? 2 : 0)}`, yFormat: (v) => String(v), includeZero: true,
    tooltip: (p) => [title(p.name), [[null, "Price", price(p.price)], [null, "Popularity", num(p.popularity_score)], [null, "Rank", `#${p.popularity_rank}`]]],
    onClick: (p) => { location.hash = `#product/${encodeURIComponent(p.sku)}`; },
  });
  const byWeek = {};
  for (const p of all) {
    if (!p.published) continue;
    const dt = new Date(p.published + "T12:00:00");
    dt.setDate(dt.getDate() - dt.getDay());
    const key = dt.toISOString().slice(0, 10);
    (byWeek[key] = byWeek[key] || []).push(p);
  }
  const weeks = Object.keys(byWeek).sort();
  columns(weeksHost, {
    label: "Products first published per week", labels: weeks.map((w) => shortDay(w)),
    series: [{ cls: "c1", values: weeks.map((w) => byWeek[w].length) }], height: 220,
    tooltip: (i) => [`Week of ${shortDay(weeks[i])}`, byWeek[weeks[i]].slice(0, 8).map((p) => [null, title(p.name), price(p.price)])],
  });
}
