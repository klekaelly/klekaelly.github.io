// Table & charts → At a glance: the current catalog in pictures. A few headline numbers, then the store as a
// treemap, price ranges by aisle, dietary options and allergens by aisle, arrivals by month, how concentrated
// popularity is, and where products come from. Hover anything for details; most things click through.

import { h } from "../core/dom.js";
import { num, price, title } from "../core/format.js";
import { columns, hbars, lines } from "../ui/charts.js";
import { heatmap, rampLegend, strip, treemap } from "../ui/charts-extra.js";
import { calc, card, cardHead, chartBox, tile } from "../ui/components.js";
import { browseFor } from "./browse.js";

// Sections in a fixed color order (categorical colors follow the section, never its rank)
const SECTIONS = [["Food", "c1"], ["Beverages", "c2"], ["Everything Else", "c3"], ["Flowers & Plants", "c4"]];
const sectionOf = (p) => (p.section === "Plants" ? "Flowers & Plants" : p.section);
const DIETARY = ["Vegan", "Gluten Free", "Dairy Free", "Organic", "Kosher"];
const ALLERGENS = ["Milk", "Egg", "Wheat", "Soy", "Sesame", "Peanuts", "Tree nuts", "Fish", "Shellfish"];
const MIN_AISLE = 5;   // smaller aisles are left out of per-aisle comparisons (a share of 2 products says little)

const median = (xs) => { const v = xs.filter((x) => x != null).sort((a, b) => a - b); return v.length ? v[Math.floor((v.length - 1) / 2)] : null; };
const open = (p) => { location.hash = `#product/${encodeURIComponent(p.sku)}`; };
const pct = (x) => `${Math.round(x * 100)}%`;
const legend = (items) => h("div", { class: "legend" }, items.map(([label, cls]) => h("span", {}, h("i", { class: `swatch ${cls}` }), label)));

// "Product of USA", "U.S.A.", "Manufactured in United States" → "United States"; two or more countries are grouped
const COUNTRY_ALIASES = { "usa": "United States", "us": "United States", "united states of america": "United States", "california": "United States",
  "uk": "United Kingdom", "republic of korea": "South Korea", "korea": "South Korea" };
const ORIGIN_VERB = /\b(?:products?|made|produced|manufactured|packed|grown|processed|bottled|roasted|baked|blended|distilled|brewed|prepared|harvested|imported|crafted)\s+(?:of|in|from)\s+/i;
function country(raw) {
  if (/do not use/i.test(raw)) return null;
  const names = [...new Set(raw.split(new RegExp(ORIGIN_VERB, "gi")).map((n) => n.replace(/^[\s.,;&]+|[\s.,;&]+$/g, "").replace(/^the\s+/i, ""))
    .map((n) => n.replace(/\s*\b(?:products?|made|produced|manufactured|packed|grown|processed)(?:\s+(?:of|in|from))?\s*$/i, "")).filter(Boolean).map((n) => COUNTRY_ALIASES[n.replace(/\./g, "").trim().toLowerCase()] || n))];
  if (!names.length) return null;
  return names.length > 1 || /\b(and|or)\b|[,/&]/i.test(names[0]) ? "More than one country" : names[0];
}

function byAisle(products) {
  const groups = new Map();
  for (const p of products) {
    if (!p.aisle) continue;
    const g = groups.get(p.aisle) || { aisle: p.aisle, section: sectionOf(p), items: [] };
    g.items.push(p);
    groups.set(p.aisle, g);
  }
  for (const g of groups.values()) {
    g.medianPrice = median(g.items.map((p) => p.price));
    g.medianPop = median(g.items.map((p) => p.popularity_score));
  }
  return [...groups.values()];
}

export function glance(view, d) {
  const all = d.products;
  const aisles = byAisle(all);
  const big = aisles.filter((a) => a.items.length >= MIN_AISLE);

  // Headline numbers
  const scores = all.map((p) => p.popularity_score).filter((s) => s != null).sort((a, b) => b - a);
  const total = scores.reduce((a, s) => a + s, 0);
  const top10 = scores.slice(0, Math.ceil(scores.length / 10)).reduce((a, s) => a + s, 0);
  const newest = all.map((p) => p.published).filter(Boolean).sort().at(-1);
  const since = newest ? new Date(new Date(newest + "T12:00:00") - 30 * 864e5).toISOString().slice(0, 10) : null;
  const recent = all.filter((p) => p.published && since && p.published > since).sort((a, b) => (a.popularity_rank ?? 1e9) - (b.popularity_rank ?? 1e9));
  const limited = all.filter((p) => p.label);
  const hottest = [...big].sort((a, b) => b.medianPop - a.medianPop)[0];

  const hosts = { tree: chartBox(), strip: chartBox(), months: chartBox(), curve: chartBox(), countries: chartBox() };
  const popLo = Math.min(...aisles.map((a) => a.medianPop ?? Infinity)), popHi = Math.max(...aisles.map((a) => a.medianPop ?? 0));

  view.append(
    h("div", { class: "tiles" },
      tile("Top 10% of products", total ? pct(top10 / total) : "—", { calc: true, sub: "of all popularity: a few products get most of the activity" }),
      tile("New in the last 30 days", String(recent.length), { sub: recent[0] ? `most popular: ${title(recent[0].name)}` : "" }),
      tile("Limited or seasonal", all.length ? pct(limited.length / all.length) : "—", { sub: `${limited.length} products won't be around for long` }),
      tile("Busiest aisle", hottest ? hottest.aisle : "—", { calc: true, sub: hottest ? `highest median popularity (${num(hottest.medianPop)})` : "" })),
    card(cardHead("The store at a glance", "Each box is an aisle: its size is the number of products, its color the median popularity. Click one to browse it."),
      hosts.tree, rampLegend(num(popLo), num(popHi), "Median popularity")),
    card(cardHead("Price ranges by aisle", "Every product is a dot at its price; the dark line is the aisle's median. Hover to see a product, click to open it."), hosts.strip),
    h("div", { class: "grid-2" },
      card(cardHead("Dietary options by aisle", "Share of each aisle's products with the label. Click a cell to browse those products."),
        heatmap(big.sort((a, b) => b.items.length - a.items.length), DIETARY,
          (a, label) => { const n = a.items.filter((p) => p.dietary.includes(label)).length; return { share: n / a.items.length, count: n, total: a.items.length }; },
          { rowLabel: (a) => a.aisle, rowSub: (a) => a.items.length,
            tooltip: (a, label, x) => [`${a.aisle}: ${label}`, [[null, "Products", `${x.count} of ${x.total}`], [null, "Share", pct(x.share)]]],
            onClick: (a, label) => browseFor({ section: a.section, aisle: a.aisle, tag: label }) }),
        rampLegend("0%", "most", "Share of the aisle")),
      card(cardHead("Allergens by aisle", "Share of each aisle's products whose allergen statement says it contains the allergen (products with a statement only). Always check the package."),
        heatmap(big.filter((a) => a.items.some((p) => p.allergy)), ALLERGENS,
          (a, allergen) => {
            const stated = a.items.filter((p) => p.allergy);
            const n = stated.filter((p) => p.allergy.contains.includes(allergen)).length;
            return { share: n / stated.length, count: n, total: stated.length, may: stated.filter((p) => p.allergy.may.includes(allergen)).length };
          },
          { rowLabel: (a) => a.aisle, max: 1,
            tooltip: (a, allergen, x) => [`${a.aisle}: ${allergen}`, [[null, "Contains", `${x.count} of ${x.total}`], [null, "May contain", String(x.may)]]] }),
        rampLegend("0%", "100%", "Share that contains it"))),
    h("div", { class: "grid-2" },
      card(cardHead("New arrivals by month", "Products by the month they were first published, by section. Seasonal waves show up here."), hosts.months,
        legend(SECTIONS.map(([s, cls]) => [s, cls]))),
      card(cardHead(h("span", {}, "How concentrated popularity is", calc()),
        "Products ranked from most to least popular: the share of all popularity held by the top x%. The dashed line is what equal shares would look like."), hosts.curve,
        legend([["Actual", "c1"], ["Equal shares", "muted-swatch"]]))),
    card(cardHead("Where products come from", "Country of origin, as the website gives it (top 12)"), hosts.countries));

  // The store as a treemap: sections, then aisles
  treemap(hosts.tree, SECTIONS.map(([s]) => ({
    label: s, children: aisles.filter((a) => a.section === s).map((a) => ({
      label: a.aisle, value: a.items.length, sub: `${a.items.length} products`, aisle: a,
      shade: popHi > popLo ? ((a.medianPop ?? popLo) - popLo) / (popHi - popLo) : 0.5 })),
  })).filter((g) => g.children.length), {
    label: "Aisles by number of products, colored by median popularity", height: 400,
    tooltip: (c) => [c.label, [[null, "Products", String(c.value)], [null, "Median popularity", num(c.aisle.medianPop)],
      [null, "Median price", price(c.aisle.medianPrice)], [null, "New", String(c.aisle.items.filter((p) => p.is_new).length)],
      [null, "Most popular", title([...c.aisle.items].sort((a, b) => (a.popularity_rank ?? 1e9) - (b.popularity_rank ?? 1e9))[0].name)]]],
    onClick: (c) => browseFor({ section: c.aisle.section, aisle: c.aisle.aisle }),
  });

  // Prices by aisle
  const priced = big.map((a) => ({ label: a.aisle, median: a.medianPrice, items: a.items.filter((p) => p.price != null).map((p) => ({ ...p, x: p.price })) }))
    .filter((r) => r.items.length).sort((a, b) => a.median - b.median);
  strip(hosts.strip, priced, {
    label: "Product prices by aisle", labelWidth: 200, xFormat: (v) => `$${v}`,
    tooltip: (p, row) => [title(p.name), [[null, "Price", price(p.price)], [null, "Size", p.size || "—"], [null, `${row.label} median`, price(row.median)],
      [null, "Rank", p.popularity_rank ? `#${p.popularity_rank}` : "—"]]],
    onClick: open,
  });

  // Arrivals by month, the last 24 months
  if (newest) {
    const months = [];
    const end = new Date(newest + "T12:00:00");
    for (let i = 23; i >= 0; i--) months.push(new Date(end.getFullYear(), end.getMonth() - i, 1));
    const key = (dt) => `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}`;
    const keys = months.map(key);
    const counts = Object.fromEntries(SECTIONS.map(([s]) => [s, keys.map(() => 0)]));
    const items = keys.map(() => []);
    for (const p of all) {
      const i = p.published ? keys.indexOf(p.published.slice(0, 7)) : -1;
      if (i < 0 || !counts[sectionOf(p)]) continue;
      counts[sectionOf(p)][i] += 1;
      items[i].push(p);
    }
    columns(hosts.months, {
      label: "Products first published per month, by section", stacked: true, height: 240,
      labels: months.map((dt) => dt.toLocaleDateString(undefined, { month: "short", year: "2-digit" })),
      series: SECTIONS.map(([s, cls]) => ({ cls, values: counts[s] })),
      tooltip: (i) => [months[i].toLocaleDateString(undefined, { month: "long", year: "numeric" }),
        [...SECTIONS.filter(([s]) => counts[s][i]).map(([s, cls]) => [cls, s, String(counts[s][i])]),
          ...items[i].sort((a, b) => (a.popularity_rank ?? 1e9) - (b.popularity_rank ?? 1e9)).slice(0, 4).map((p) => [null, title(p.name), price(p.price)])]],
    });
  }

  // Popularity concentration: share of all popularity held by the top x% of products
  if (total) {
    const n = scores.length, labels = [], actual = [], equal = [];
    let cum = 0, k = 0;
    for (let x = 0; x <= 100; x++) {
      const upto = Math.round((x / 100) * n);
      while (k < upto) cum += scores[k++];
      labels.push(`${x}%`); actual.push(Math.round((cum / total) * 1000) / 10); equal.push(x);
    }
    lines(hosts.curve, {
      label: "Share of popularity held by the top products", labels, height: 240, yFormat: (v) => `${v}%`,
      series: [{ cls: "s1", values: actual }, { cls: "muted-line", values: equal, dashed: true }],
      tooltip: (i) => [`Top ${i}% of products (${Math.round((i / 100) * n).toLocaleString()})`, [["c1", "Share of all popularity", `${actual[i]}%`]]],
    });
  }

  // Countries of origin
  const countries = new Map();
  for (const p of all) {
    if (!p.country) continue;
    const c = country(p.country);
    if (!c) continue;
    countries.set(c, (countries.get(c) || 0) + 1);
  }
  hbars(hosts.countries, [...countries].sort((a, b) => b[1] - a[1]).slice(0, 12)
    .map(([c, n]) => ({ label: c, value: n, text: `${n} (${pct(n / all.length)})`, cls: "s1" })), { label: "Products by country of origin", labelWidth: 150, valueWidth: 100 });
}
