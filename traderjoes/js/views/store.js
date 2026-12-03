// Table & charts: the sub-pages, for working in the store. At a glance is in glance.js, Overview and
// All products in products.js; here: Aisles, New & limited, Allergens, Value (unit prices) and Changes.
// Every sub-page can be printed (Print, or Ctrl+P): navigation and controls are left off the paper.

import { api } from "../core/api.js";
import { h } from "../core/dom.js";
import { day, num, price, title } from "../core/format.js";
import { hbars } from "../ui/charts.js";
import { calc, card, cardHead, cell, chartBox, control, linkRow, showMore, table, tile } from "../ui/components.js";
import { browseFor } from "./browse.js";
import { glance } from "./glance.js";
import { allProducts, overview, unitPrice } from "./products.js";
import { weeklyNudge } from "./trends.js";

const PAGES = [
  ["aisles", "Aisles"], ["new", "New & limited"], ["allergens", "Allergens"], ["value", "Value"], ["all", "All products"],
];
const ALLERGENS = ["Milk", "Egg", "Wheat", "Soy", "Sesame", "Peanuts", "Tree nuts", "Fish", "Shellfish"];
// Kept while the dashboard is open
const state = { days: 30, avoid: new Set(), strict: true, allergenAisle: "", valueAisle: "", valueUnit: "oz" };

const median = (xs) => { const v = xs.filter((x) => x != null).sort((a, b) => a - b); return v.length ? v[Math.floor((v.length - 1) / 2)] : null; };
const productLink = (p) => h("a", { href: `#product/${encodeURIComponent(p.sku)}` }, title(p.name));
const open = (p) => `#product/${encodeURIComponent(p.sku)}`;
const aisles = (all) => [...new Set(all.map((p) => p.aisle).filter(Boolean))].sort();
const select = (options, value, onchange, label) => {
  const el = h("select", { "aria-label": label }, options.map(([v, text]) => h("option", { value: v, selected: v === value }, text)));
  el.addEventListener("change", () => onchange(el.value));
  return el;
};
function bar(value, max, cls = "") {
  return h("div", { class: "cell-bar" }, h("span", { class: `cell-bar-fill ${cls}`, style: { width: `${max ? Math.max(2, (value / max) * 100) : 0}%` } }),
    h("span", { class: "cell-bar-text" }, value.toLocaleString()));
}

export async function tables(view, sub) {
  if (sub === "trends") return void location.replace("#trends");   // Trends moved to its own tab
  const page = PAGES.some(([k]) => k === sub) ? sub : "aisles";
  const d = await api("/api/products");
  // Store pages use the current catalog (the newest full snapshot); All products shows everything
  const older = d.products.filter((p) => !p.current).length;
  const current = { ...d, products: d.products.filter((p) => p.current) };
  const nav = h("nav", { class: "subnav no-print", "aria-label": "Table & charts pages" },
    PAGES.map(([k, label]) => h("a", { href: `#table/${k}`, "aria-current": k === page ? "page" : "false" }, label)),
    h("button", { type: "button", class: "print-btn", onclick: () => print(), title: "Print this page (navigation and controls are left out)" }, "Print"));
  const newest = d.summary.snapshots.at(-1);
  const stamp = h("p", { class: "muted small print-only" },
    `Trader Joe's products · store ${newest ? newest.store_code : "?"} · snapshot ${newest ? day(newest.captured) : "?"} · printed ${day(new Date().toISOString())}`);
  const note = older && !["all", "overview", "changes"].includes(page)
    ? h("p", { class: "muted small" }, `The current catalog: ${current.products.length.toLocaleString()} products. `,
      `${older} no longer listed are in All products.`) : "";
  view.replaceChildren(...[nav, stamp, weeklyNudge(d.summary), note].filter(Boolean));
  const body = h("div", { class: "view" });
  view.append(body);
  const render = { glance, overview, all: allProducts, aisles: aislesPage, new: newPage, allergens: allergensPage, value: valuePage, changes: changesPage }[page];
  await render(body, ["all", "overview"].includes(page) ? d : current);
}

// ---------- Aisles ----------
function aislesPage(view, d) {
  const all = d.products;
  const groups = {};
  for (const p of all) {
    const key = p.aisle || p.section || "Not categorized";
    (groups[key] = groups[key] || { aisle: key, section: p.aisle ? p.section : "", items: [] }).items.push(p);
  }
  const rows = Object.values(groups).map((g) => {
    const byRank = [...g.items].sort((a, b) => (a.popularity_rank ?? 1e9) - (b.popularity_rank ?? 1e9));
    return { ...g, count: g.items.length, isNew: g.items.filter((p) => p.is_new).length,
      limited: g.items.filter((p) => p.label).length, median: median(g.items.map((p) => p.price)),
      pop: median(g.items.map((p) => p.popularity_score)), top: byRank[0] };
  }).sort((a, b) => b.count - a.count);
  const maxCount = Math.max(...rows.map((r) => r.count)), maxPop = Math.max(...rows.map((r) => r.pop || 0));
  const popHost = chartBox();
  view.append(
    card(cardHead("Aisles", "Every aisle, with its products. Click a row to browse it; sort by any column."),
      table([["Aisle"], ["Section"], ["Products"], ["New", "num"], ["Limited / seasonal", "num"], [["Median price", calc()], "num"]],
      rows.map((r) => {
        const go = () => browseFor(r.section ? { section: r.section, aisle: r.aisle } : r.aisle === "Not categorized" ? {} : { section: r.aisle });
        return h("tr", { class: "clickable", tabindex: "0", title: `Browse ${r.aisle}`, onclick: go, onkeydown: (e) => { if (e.key === "Enter") go(); } }, [
          h("td", { class: "wrap" }, h("strong", {}, r.aisle)), cell(r.section, r.section, "small"),
          h("td", { "data-sort": r.count }, bar(r.count, maxCount)),
          cell(r.isNew || "—", r.isNew), cell(r.limited || "—", r.limited), cell(price(r.median), r.median),
        ]);
      }), "No products.", "aisles")));
}

// ---------- New & limited ----------
function newPage(view, d) {
  const all = d.products;
  const newestDate = all.map((p) => p.published).filter(Boolean).sort().at(-1);
  const since = newestDate ? new Date(new Date(newestDate + "T12:00:00") - state.days * 864e5).toISOString().slice(0, 10) : null;
  const arrivals = all.filter((p) => p.published && since && p.published > since).sort((a, b) => b.published.localeCompare(a.published));
  const limited = all.filter((p) => p.label).sort((a, b) => (a.aisle || "").localeCompare(b.aisle || "") || (a.popularity_rank ?? 1e9) - (b.popularity_rank ?? 1e9));
  const featured = all.filter((p) => p.promoted).sort((a, b) => (a.popularity_rank ?? 1e9) - (b.popularity_rank ?? 1e9));
  const marked = all.filter((p) => p.is_new);
  const days = select([[7, "7 days"], [30, "30 days"], [90, "90 days"], [365, "a year"]].map(([v, t]) => [String(v), t]), String(state.days),
    (v) => { state.days = Number(v); view.replaceChildren(); newPage(view, d); }, "Arrived within");
  const productRow = (p, extra = []) => linkRow([
    cell(day(p.published), p.published, ""), h("td", { class: "wrap" }, productLink(p)), cell(p.aisle || "—", p.aisle, "small wrap"),
    cell(price(p.price), p.price), ...extra], open(p), "Open this product");
  let lastAisle = null;
  const limitedRows = [];
  for (const p of limited) {
    if (p.aisle !== lastAisle) { limitedRows.push(h("tr", { class: "group-row" }, h("th", { colspan: 5 }, p.aisle || "Not categorized"))); lastAisle = p.aisle; }
    limitedRows.push(productRow(p, [cell(p.label, p.label, "small")]));
  }
  view.append(
    h("div", { class: "tiles" },
      tile(`New in ${days.selectedOptions[0].text}`, String(arrivals.length), { sub: `first published after ${day(since)}` }),
      tile("Marked new", String(marked.length), { sub: "the website's new_product flag" }),
      tile("Limited / seasonal", String(limited.length), { sub: "the website's product label" }),
      tile("Featured", String(featured.length), { sub: "promotion = 1 (meaning not documented)" })),
    card(cardHead("New arrivals", "Newest first, by first-published date. Handy for knowing what customers will ask about.", control("Arrived within", days)),
      table([["First published"], ["Product"], ["Aisle"], ["Price", "num"]], arrivals.map((p) => productRow(p)),
        "Nothing first published in that window.", "arrivals")),
    card(cardHead("Limited time & seasonal", "Products the website labels limited time or seasonal, by aisle. They won't be around for long."),
      table([["First published"], ["Product"], ["Aisle"], ["Price", "num"], ["Label"]], limitedRows, "No labeled products in the snapshot.", "limited")),
    featured.length ? card(cardHead("Featured by the site", "promotion = 1 in the website. These look like the website's spotlighted products; the field isn't documented."),
      table([["First published"], ["Product"], ["Aisle"], ["Price", "num"]], featured.map((p) => productRow(p)), "", "featured")) : "");
}

// ---------- Allergens ----------
function allergensPage(view, d) {
  const all = d.products;
  const withStatement = all.filter((p) => p.allergy);
  const inAisle = (p) => !state.allergenAisle || p.aisle === state.allergenAisle;
  const mentions = (p, a) => p.allergy.contains.includes(a) || (state.strict && p.allergy.may.includes(a));
  const results = withStatement.filter((p) => inAisle(p) && [...state.avoid].every((a) => !mentions(p, a)))
    .sort((a, b) => (a.popularity_rank ?? 1e9) - (b.popularity_rank ?? 1e9));
  const noStatement = all.filter((p) => !p.allergy && inAisle(p)).length;
  const redraw = () => { view.replaceChildren(); allergensPage(view, d); };
  const chips = h("div", { class: "chip-line" }, ALLERGENS.map((a) => h("button", { type: "button", class: `fchip${state.avoid.has(a) ? " on" : ""}`,
    "aria-pressed": state.avoid.has(a) ? "true" : "false", onclick: () => { state.avoid.has(a) ? state.avoid.delete(a) : state.avoid.add(a); redraw(); } }, a)));
  const strict = h("input", { type: "checkbox", checked: state.strict });
  strict.addEventListener("change", () => { state.strict = strict.checked; redraw(); });
  const aisle = select([["", "All aisles"], ...aisles(all).map((a) => [a, a])], state.allergenAisle, (v) => { state.allergenAisle = v; redraw(); }, "Aisle");
  const countHost = chartBox();
  const avoiding = [...state.avoid].join(", ");
  view.append(
    h("div", { class: "caution" }, h("strong", {}, "Always check the package. "),
      "This reads the allergen statements on the website (\"CONTAINS …\", \"MAY CONTAIN …\") as of the snapshot. A product with no statement captured is left out, not called allergen-free, and statements can change. For a customer with an allergy, the label on the product in the store is what counts."),
    card(cardHead("Products whose statement doesn't mention…", `${withStatement.length.toLocaleString()} products have an allergen statement in the snapshot.`),
      h("div", { class: "controls no-print" }, chips),
      h("div", { class: "controls no-print" }, h("label", { class: "control check" }, strict, h("span", {}, "Also avoid \"may contain\"")), control("Aisle", aisle)),
      h("p", {}, state.avoid.size
        ? [h("strong", {}, `${results.length.toLocaleString()} products`), ` with a statement that doesn't mention ${avoiding}${state.strict ? " (including \"may contain\")" : ""}`,
          state.allergenAisle ? ` in ${state.allergenAisle}` : "", `. ${noStatement.toLocaleString()} more have no statement captured: check their labels.`]
        : "Choose the allergens to avoid."),
      state.avoid.size ? table([["Product"], ["Aisle"], ["Price", "num"], ["Contains"], ["May contain"]],
        results.map((p) => linkRow([h("td", { class: "wrap" }, productLink(p)), cell(p.aisle || "—", p.aisle, "small wrap"), cell(price(p.price), p.price),
          cell(p.allergy.contains.join(", ") || "—", p.allergy.contains.join(","), "small wrap"), cell(p.allergy.may.join(", ") || "—", p.allergy.may.join(","), "small wrap")],
        open(p), "Open this product")), "Nothing matches.", "allergen-free") : ""),
    card(cardHead("How common each allergen is", "Products whose statement says contains, or only may contain"), countHost));
  hbars(countHost, ALLERGENS.map((a) => {
    const c = withStatement.filter((p) => p.allergy.contains.includes(a)).length, m = withStatement.filter((p) => p.allergy.may.includes(a)).length;
    return { label: a, value: c + m, text: `${c} contain · ${m} may`, cls: "s1" };
  }), { label: "Products per allergen", labelWidth: 90, valueWidth: 150 });
}

// ---------- Value ----------
function valuePage(view, d) {
  const all = d.products;
  const redraw = () => { view.replaceChildren(); valuePage(view, d); };
  const priced = all.filter((p) => p.unit_price != null && p.unit === state.valueUnit && (!state.valueAisle || p.aisle === state.valueAisle))
    .sort((a, b) => a.unit_price - b.unit_price);
  const unit = select([["oz", "per ounce (weight)"], ["fl oz", "per fluid ounce"], ["each", "per item"]], state.valueUnit, (v) => { state.valueUnit = v; redraw(); }, "Unit");
  const aisle = select([["", "All aisles"], ...aisles(all).map((a) => [a, a])], state.valueAisle, (v) => { state.valueAisle = v; redraw(); }, "Aisle");
  const bandsHost = chartBox();
  const bands = [[0, 2], [2, 3], [3, 4], [4, 5], [5, 7], [7, 10], [10, 15], [15, 1e9]];
  const inAisle = all.filter((p) => p.price != null && (!state.valueAisle || p.aisle === state.valueAisle));
  const mid = median(priced.map((p) => p.unit_price));
  let valueTable;
  view.append(
    card(cardHead("Unit prices", "Price divided by package size, so different sizes compare: pounds become ounces, liters and pints become fluid ounces. Cheapest first.",
      control("Unit", unit), control("Aisle", aisle)),
    h("p", { class: "muted small" }, `${priced.length.toLocaleString()} products${mid != null ? ` · median ${unitPrice({ unit_price: mid, unit: state.valueUnit })}` : ""}`),
    valueTable = table([["Product"], ["Aisle"], ["Size"], ["Price", "num"], [["Unit price", calc()], "num"], [["vs median", calc()], "num"]],
      priced.map((p) => linkRow([h("td", { class: "wrap" }, productLink(p)), cell(p.aisle || "—", p.aisle, "small wrap"), cell(p.size || "—", p.size, ""),
        cell(price(p.price), p.price), cell(unitPrice(p), p.unit_price),
        cell(mid ? `${Math.round((p.unit_price / mid - 1) * 100)}%` : "—", mid ? p.unit_price / mid : null)], open(p), "Open this product")),
      "No products with that unit here.", "unit-prices"), showMore(valueTable)),
    card(cardHead("Price points", `How many products sell at each price${state.valueAisle ? ` in ${state.valueAisle}` : ""}`), bandsHost));
  hbars(bandsHost, bands.map(([lo, hi]) => ({
    label: hi > 1e8 ? `$${lo}+` : `$${lo}–${(hi - 0.01).toFixed(2)}`, value: inAisle.filter((p) => p.price >= lo && p.price < hi).length,
    text: String(inAisle.filter((p) => p.price >= lo && p.price < hi).length), cls: "s1" })), { label: "Products per price band", labelWidth: 100 });
}

// ---------- Changes ----------
async function changesPage(view) {
  const c = await api("/api/changes");
  if (!c.available) {
    view.append(card(cardHead("Changes between snapshots"),
      h("p", {}, `This compares the two newest full snapshots (every page of one store's catalog). There ${c.full_snapshots === 1 ? "is 1" : `are ${c.full_snapshots}`} so far: run the console script again another day and import it (see Overview → Add products).`)));
    return;
  }
  const at = (s) => new Date(s.captured_at || s.captured + "T12:00:00");
  const hours = (at(c.after) - at(c.before)) / 36e5;
  const gap = hours < 48 ? `${Math.max(1, Math.round(hours))} hour${Math.round(hours) === 1 ? "" : "s"}` : `${Math.round(hours / 24)} days`;
  const when = (s) => at(s).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  const brief = (r, extra) => linkRow([h("td", { class: "wrap" }, productLink(r)), cell(r.aisle || "—", r.aisle, "small wrap"), ...extra], open(r), "Open this product");
  const signed = (v, fmt) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${fmt(Math.abs(v))}`;
  view.append(
    h("p", { class: "muted" }, `Store ${c.store}: ${when(c.before)} (${c.before.items.toLocaleString()} products) → ${when(c.after)} (${c.after.items.toLocaleString()} products), about ${gap} apart.`),
    h("div", { class: "tiles" },
      tile("Added", String(c.added.length), { sub: "listed now, not before" }),
      tile("No longer listed", String(c.gone.length), { sub: "listed before, not now" }),
      tile("Price changes", String(c.prices.length), { sub: "same product, new price" }),
      tile("Popularity rose", String(c.popularity_changed), { calc: true, sub: "products whose score changed" })),
    card(cardHead("Price changes", "Biggest changes first"),
      table([["Product"], ["Aisle"], ["Before", "num"], ["Now", "num"], ["Change", "num"]],
        c.prices.map((r) => brief(r, [cell(price(r.before), r.before), cell(price(r.after), r.after),
          h("td", { class: `num ${r.change > 0 ? "neg" : "pos"}`, "data-sort": r.change }, signed(r.change, price))])), "No price changes.", "price-changes")),
    h("div", { class: "grid-2" },
      card(cardHead("Added", "In the newer snapshot only"),
        table([["Product"], ["Aisle"], ["Price", "num"]], c.added.map((r) => brief(r, [cell(price(r.price), r.price)])), "Nothing added.", "added")),
      card(cardHead("No longer listed", "In the older snapshot only. The query asks for available products, so this can mean sold out or paused at the store, not only discontinued."),
        table([["Product"], ["Aisle"], ["Price", "num"]], c.gone.map((r) => brief(r, [cell(price(r.price), r.price)])), "Nothing gone.", "gone"))),
    card(cardHead(h("span", {}, "Trending now", calc()), "The biggest popularity gains between the two snapshots. The website's score only went up here, by about 10% an hour: it seems to count recent activity, so gains show what's moving right now."),
      table([["Product"], ["Aisle"], ["Before", "num"], ["Now", "num"], [["Gain", calc()], "num"], [["Gain %", calc()], "num"]],
        c.popularity.map((r) => brief(r, [cell(num(r.before), r.before), cell(num(r.after), r.after), cell(signed(r.change, num), r.change),
          cell(r.before ? `${Math.round((r.change / r.before) * 100)}%` : "—", r.before ? r.change / r.before : null)])), "No popularity changes.", "trending")));
}
