// Trends (a main page): how the catalog changes. Two sources, named on every section:
//  * weekly history (src/history.py, src/trends.py): one point per full snapshot, so it grows each week;
//  * the newest snapshot's own website dates (first published), which reach back years, but only for
//    products still listed (discontinued ones are gone), and not February 2021, when the website launched.
// Ranks, not scores, are compared across snapshots (the score rises through the day).

import { api } from "../core/api.js";
import { h } from "../core/dom.js";
import { day, price, title } from "../core/format.js";
import { columns, hbars, lines } from "../ui/charts.js";
import { calc, card, cardHead, cell, chartBox, linkRow, showMore, table, tile } from "../ui/components.js";

const open = (r) => `#product/${encodeURIComponent(r.sku)}`;
const productCell = (r) => h("td", { class: "wrap" }, h("a", { href: open(r) }, title(r.name)));
const aisleCell = (r) => cell(r.aisle || "—", r.aisle, "small wrap");
const at = (iso) => new Date(iso.length > 10 ? iso : `${iso}T12:00:00`);
const legend = (items) => h("div", { class: "legend" }, items.map(([label, cls]) => h("span", {}, h("i", { class: `swatch ${cls}` }), label)));
const signed = (n, fmt = (x) => x.toLocaleString()) => (n > 0 ? `+${fmt(n)}` : n < 0 ? `−${fmt(-n)}` : "no change");
const SECTIONS = [["Food", "c1"], ["Beverages", "c2"], ["Everything else", "c3"]];
const sectionOf = (name) => (name === "Food" || name === "Beverages" ? name : "Everything else");

/** A snapshot's label: the date, plus the time when two snapshots share a date. */
function labels(isos) {
  const dates = isos.map((x) => x.slice(0, 10));
  return isos.map((x) => {
    const d = at(x).toLocaleDateString(undefined, { month: "short", day: "numeric" });
    return dates.filter((y) => y === x.slice(0, 10)).length > 1 ? `${d} ${at(x).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}` : d;
  });
}
const when = (iso) => labels([iso])[0];

/** "Your newest full snapshot is 9 days old" when it's been more than a week (null otherwise). */
export function weeklyNudge(summary) {
  const full = summary.snapshots.filter((s) => s.complete && (s.page_info || {}).total_pages >= 2).at(-1);
  if (!full) return null;
  const days = Math.floor((Date.now() - new Date(`${full.captured}T12:00:00`)) / 864e5);
  if (days <= 7) return null;
  return h("p", { class: "nudge small" }, `Your newest full snapshot is ${days} days old. `,
    h("span", { class: "wide-only" }, "For this week's, click Take a snapshot (top right)."),
    h("span", { class: "phone-only" }, "This week's is taken on the computer: Take a snapshot, at the top of any page there."));
}

function source(text) { return h("p", { class: "source small" }, text); }

function section(id, heading, intro, ...children) {
  return h("section", { class: "trend-section", id: `trend-${id}` },
    h("div", { class: "trend-head" }, h("h2", {}, heading), intro ? h("p", { class: "muted" }, intro) : null), ...children);
}

function goingFast(t) {
  if (t.going_fast_weeks >= 2) {
    return card(cardHead("Going fast regulars", `Products most often on the site's going-fast list (${t.going_fast_weeks} snapshots with the list). What "going fast" measures isn't documented.`),
      table([["Product"], ["Aisle"], ["Snapshots on the list", "num"], ["Best place", "num"], ["Now", "num"]],
        t.going_fast.map((r) => linkRow([productCell(r), aisleCell(r), cell(`${r.weeks} of ${t.going_fast_weeks}`, r.weeks),
          cell(`#${r.best}`, r.best), cell(r.now ? `#${r.now}` : "—", r.now)], open(r), "Open this product")), "", "going-fast"));
  }
  if (!t.going_fast_now.length) {
    return card(cardHead("Going fast", "The site's going-fast list hasn't been captured yet: the snapshot asks for it at the end of each full run."));
  }
  const list = table([["Place", "num"], ["Product"], ["Aisle"], ["Price", "num"], ["Label"], ["Popularity rank", "num"]],
    t.going_fast_now.map((r) => linkRow([cell(`#${r.place}`, r.place), productCell(r), aisleCell(r), cell(price(r.price), r.price),
      cell(r.label || "", r.label, "small"), cell(r.rank ? `#${r.rank}` : "—", r.rank)], open(r), "Open this product")), "", "going-fast-now");
  return card(cardHead("Going fast now", `The site's going-fast list in the newest snapshot, in its order. It was first captured in this snapshot; once a second one has it, this becomes the products most often on the list. What "going fast" measures isn't documented.`),
    list, showMore(list, 25));
}

const rankText = (ranks) => ranks.map((r) => (r ? `#${r}` : "–")).join(" → ");

export async function trendsPage(view) {
  const [t, products] = await Promise.all([api("/api/trends"), api("/api/products")]);
  const nudge = weeklyNudge(products.summary);
  const snaps = t.snapshots, cmp = t.compare, launches = t.launches;
  if (!snaps.length) {
    view.replaceChildren(card(cardHead("Trends", "How the catalog changes over time"),
      h("p", {}, "There are no full snapshots yet. Click Take a snapshot (top right): each full snapshot adds a point here.")));
    return;
  }
  const lab = labels(snaps.map((s) => s.captured_at));
  const newest = snaps.at(-1), first = snaps[0];
  const sections = [];
  const jump = (id, text) => h("button", { type: "button", class: "link", onclick: () => document.getElementById(`trend-${id}`)?.scrollIntoView({ behavior: "smooth" }) }, text);

  // ---------- header ----------
  const depth = snaps.length < 6
    ? `${snaps.length} full snapshot${snaps.length === 1 ? "" : "s"} so far, so week-to-week trends are early: each weekly snapshot adds a point.`
    : `${snaps.length} full snapshots.`;
  const head = card(
    cardHead("Trends", `Week by week, ${day(first.captured_at)} to ${day(newest.captured_at)}.`),
    nudge,
    h("div", { class: "tiles" },
      tile("Products now", newest.products.toLocaleString(), { sub: cmp ? `${signed(cmp.products_now - cmp.products_before)} since ${when(cmp.from)}` : "the newest snapshot" }),
      tile("New", cmp ? String(cmp.added.length) : "—", { calc: true, sub: cmp ? `listed since ${when(cmp.from)}` : "needs two snapshots" }),
      tile("No longer listed", cmp ? String(cmp.gone.length) : "—", { calc: true, sub: cmp ? `since ${when(cmp.from)}` : "needs two snapshots" }),
      tile("Price changes", cmp ? String(cmp.prices.length) : "—", { calc: true, sub: cmp ? (cmp.prices.length ? `${cmp.price_ups} up · ${cmp.price_downs} down` : `none since ${when(cmp.from)}`) : "needs two snapshots" }),
      tile("Median price", price(cmp ? cmp.median_price_now : null), { calc: true, sub: cmp ? (cmp.median_price_now === cmp.median_price_before ? "unchanged" : `was ${price(cmp.median_price_before)}`) : "" }),
      tile("Limited & seasonal", newest.limited == null ? "—" : String(newest.limited + newest.seasonal), { sub: t.labeled ? `${t.labeled.by_label["Limited Time"] || 0} limited time · ${t.labeled.by_label.Seasonal || 0} seasonal` : "labels not captured" }),
      tile("Launched in 12 months", String(launches.last_year), { calc: true, sub: "still listed, by the website's dates" })),
    h("p", { class: "jump small" }, "Jump to: ", jump("week", "Since last snapshot"), " · ", jump("catalog", "Catalog over time"), " · ",
      jump("aisles", "Aisles"), " · ", jump("labels", "Limited & seasonal"), " · ", jump("launches", "Launch history")));
  sections.push(head);

  // ---------- since the last snapshot ----------
  if (cmp) {
    const addedTable = table([["Product"], ["Aisle"], ["Price", "num"], ["Label"], ["On the site since", "num"]],
      cmp.added.map((r) => linkRow([productCell(r), aisleCell(r), cell(price(r.price), r.price), cell(r.label || "", r.label, "small"),
        cell(r.published ? day(r.published) : "—", r.published)], open(r), "Open this product")), "Nothing new.", "added");
    const goneTable = table([["Product"], ["Aisle"], ["Last price", "num"], ["Label"]],
      cmp.gone.map((r) => linkRow([productCell(r), aisleCell(r), cell(price(r.price), r.price), cell(r.label || "", r.label, "small")], open(r), "Open this product")), "Nothing went away.", "gone");
    const pricesTable = table([["Product"], ["Aisle"], ["Before", "num"], ["Now", "num"], ["Change", "num"], ["%", "num"]],
      cmp.prices.map((r) => linkRow([productCell(r), aisleCell(r), cell(price(r.before), r.before), cell(price(r.after), r.after),
        h("td", { class: `num ${r.change > 0 ? "neg" : "pos"}`, "data-sort": r.change }, `${r.change > 0 ? "+" : "−"}${price(Math.abs(r.change))}`),
        h("td", { class: `num ${r.change > 0 ? "neg" : "pos"}`, "data-sort": r.pct }, `${r.pct > 0 ? "+" : ""}${r.pct}%`)], open(r), "Open this product")),
      `No price changed between ${when(cmp.from)} and ${when(cmp.to)}.`, "price-moves");
    const goneAisles = Object.entries(cmp.gone.reduce((a, r) => ({ ...a, [r.aisle || "—"]: (a[r.aisle || "—"] || 0) + 1 }), {})).sort((a, b) => b[1] - a[1]);
    const addedAisles = Object.entries(cmp.added.reduce((a, r) => ({ ...a, [r.aisle || "—"]: (a[r.aisle || "—"] || 0) + 1 }), {})).sort((a, b) => b[1] - a[1]);
    const summary = h("p", {}, `Between ${when(cmp.from)} and ${when(cmp.to)} (${cmp.days} days): `,
      h("strong", {}, `${cmp.added.length} new`), addedAisles.length ? ` (most in ${addedAisles.slice(0, 3).map(([a, n]) => `${a} ${n}`).join(", ")})` : "", ", ",
      h("strong", {}, `${cmp.gone.length} no longer listed`), goneAisles.length ? ` (most from ${goneAisles.slice(0, 3).map(([a, n]) => `${a} ${n}`).join(", ")})` : "", ", and ",
      h("strong", {}, `${cmp.prices.length} price change${cmp.prices.length === 1 ? "" : "s"}`),
      cmp.prices.length ? ` (${cmp.price_ups} up, ${cmp.price_downs} down; median ${cmp.median_pct > 0 ? "+" : ""}${cmp.median_pct}%)` : "", ".");
    sections.push(section("week", "Since the last snapshot", null,
      card(summary, source(`Compares the newest snapshot with the newest one at least 3 days older (${when(cmp.from)}); captures on the same day say little about a week. "No longer listed" means gone from the website's catalog for this store, which may be a sell-through, a seasonal end or a discontinuation.`)),
      h("div", { class: "grid-2" },
        card(cardHead(h("span", {}, "New", calc()), `${cmp.added.length} products listed now that weren't on ${when(cmp.from)}`), addedTable, showMore(addedTable, 25)),
        card(cardHead(h("span", {}, "No longer listed", calc()), `${cmp.gone.length} products on ${when(cmp.from)} that aren't listed now`), goneTable, showMore(goneTable, 25))),
      card(cardHead(h("span", {}, "Price changes", calc()), "Biggest changes first (by percent)"), pricesTable, showMore(pricesTable, 50))));
  }

  // ---------- catalog over time ----------
  const hosts = { size: chartBox(), churn: chartBox(), median: chartBox(), labels: chartBox() };
  const churnPts = t.points.slice(1);
  sections.push(section("catalog", "The catalog over time", `One point per full snapshot. Source: the weekly history (${snaps.length} snapshot${snaps.length === 1 ? "" : "s"}).`,
    h("div", { class: "grid-2" },
      card(cardHead("Products listed", "Per snapshot, by section"), hosts.size, legend(SECTIONS.map(([n, c]) => [n, c]))),
      card(cardHead(h("span", {}, "Added and no longer listed", calc()), "Per snapshot, compared with the one before"), churnPts.length ? hosts.churn : h("p", { class: "empty-note" }, "Starts with the second snapshot."),
        churnPts.length ? legend([["Added", "c3"], ["No longer listed", "c2"]]) : null)),
    h("div", { class: "grid-2" },
      card(cardHead(h("span", {}, "Median price", calc()), "Across the whole catalog, per snapshot"), hosts.median),
      card(cardHead("Limited and seasonal products", "Per snapshot; gaps are snapshots that didn't capture labels"), hosts.labels,
        legend([["Limited Time and Limited", "s1"], ["Seasonal", "s2"]])))));

  // ---------- aisles ----------
  const ar = t.aisles;
  const delta = (now, then) => (then == null ? cell("new", null, "num small") : h("td", { class: `num ${now === then ? "muted" : ""}`, "data-sort": now - then }, now === then ? "0" : signed(now - then)));
  const aislesTable = table(
    [["Aisle"], ["Products", "num"], ["Change", "num"], ["New", "num"], ["Gone", "num"], ["Price changes", "num"], ["Median price", "num"], ["Was", "num"]],
    ar.map((r) => h("tr", {}, cell(r.aisle, r.aisle, "wrap"), cell(r.products.toLocaleString(), r.products), delta(r.products, r.products_then),
      cell(String(r.added), r.added), cell(String(r.gone), r.gone), cell(String(r.price_changes), r.price_changes),
      cell(price(r.median_price), r.median_price), cell(r.median_price_then === r.median_price ? "same" : price(r.median_price_then), r.median_price_then, "num muted"))),
    "No aisles.", "aisle-trends");
  sections.push(section("aisles", "Aisle by aisle", cmp ? `Each aisle now, with changes since ${when(cmp.from)}. Click a column to sort.` : "Each aisle now.",
    card(aislesTable, source("Source: the weekly history. A median price can move with no price changes: it shifts as products arrive and leave."))));


  // ---------- limited & seasonal ----------
  const lb = t.labeled, lbHost = chartBox();
  if (lb) {
    const itemsTable = table([["Product"], ["Aisle"], ["Label"], ["Price", "num"], ["On the site since", "num"]],
      lb.items.map((r) => linkRow([productCell(r), aisleCell(r), cell(r.label, r.label, "small"), cell(price(r.price), r.price),
        cell(r.published ? day(r.published) : "—", r.published)], open(r), "Open this product")), "", "labeled");
    sections.push(section("labels", "Limited and seasonal", `${lb.total} products carry a label in the newest snapshot: ${Object.entries(lb.by_label).map(([k, v]) => `${v} ${k}`).join(", ")}.`,
      card(cardHead("By aisle", "Labeled products per aisle, newest snapshot (the 12 aisles with the most)"), lbHost, legend([["Limited Time", "c1"], ["Limited", "c2"], ["Seasonal", "c3"]])),
      card(cardHead("Newest on the site first", "Every labeled product, by the date the website first published it"), itemsTable, showMore(itemsTable, 20))));
  } else {
    sections.push(section("labels", "Limited and seasonal", null, card(h("p", { class: "empty-note" }, "The newest snapshot didn't capture labels."))));
  }

  // ---------- launch history ----------
  const lHost = chartBox(), yearHost = chartBox(), aisleHost = chartBox();
  const months = launches.months;
  const recentTable = table([["First published", "num"], ["Product"], ["Aisle"], ["Price", "num"], ["Label"]],
    launches.recent.map((r) => linkRow([cell(day(r.published), r.published), productCell(r), aisleCell(r), cell(price(r.price), r.price),
      cell(r.label || "", r.label, "small")], open(r), "Open this product")), "Nothing in the last 60 days.", "recent-launches");
  sections.push(section("launches", "Launch history", "When the website first published the products it lists now. This reaches back years, unlike the weekly history.",
    card(cardHead(h("span", {}, "Products first published per month", calc()), "The last 24 months, by section, for products still listed"), lHost,
      legend(SECTIONS.map(([n, c]) => [n, c])),
      source(`Read with care: products that were discontinued are no longer in the catalog, so older months look smaller than they were. The website's dates are when a product was put on the site, which can differ from when it reached stores. February 2021 (${launches.site_launch} products) is when the website itself launched, so it's left out. The current month is partial.`)),
    h("div", { class: "grid-2" },
      card(cardHead(h("span", {}, "Still listed, by year first published", calc()), `${launches.listed.toLocaleString()} products listed now; 2021 counts from March (February is the website's launch)`), yearHost),
      card(cardHead(h("span", {}, "Where the last 12 months' launches went", calc()), `${launches.last_year} products first published in the last 12 months, by aisle`), aisleHost)),
    card(cardHead(h("span", {}, "Launched in the last 60 days", calc()), "Newest first"), recentTable, showMore(recentTable, 25))));

  view.replaceChildren(...sections);

  // ---------- charts (drawn once their boxes are on the page, so they know their width) ----------
  const bySection = (sec) => snaps.map((s) => Object.entries(s.sections).filter(([k]) => sectionOf(k) === sec).reduce((a, [, v]) => a + v, 0));
  columns(hosts.size, {
    label: "Products listed per snapshot, by section", labels: lab, height: 220, stacked: true,
    series: SECTIONS.map(([n, cls]) => ({ cls, values: bySection(n) })),
    tooltip: (i) => [lab[i], [...SECTIONS.map(([n, cls]) => [cls, n, bySection(n)[i].toLocaleString()]), [null, "All", snaps[i].products.toLocaleString()]]],
  });
  if (churnPts.length) {
    const cl = lab.slice(1);
    columns(hosts.churn, {
      label: "Products added and no longer listed per snapshot", labels: cl, height: 220,
      series: [{ cls: "c3", values: churnPts.map((p) => p.added) }, { cls: "c2", values: churnPts.map((p) => p.gone) }],
      tooltip: (i) => [cl[i], [["c3", "Added", String(churnPts[i].added)], ["c2", "No longer listed", String(churnPts[i].gone)],
        [null, "Price changes", String(churnPts[i].price_changes)]]],
    });
  }
  lines(hosts.median, {
    label: "Median price per snapshot", labels: lab, height: 220, includeZero: false, yFormat: (v) => price(v),
    series: [{ cls: "s1", values: t.points.map((p) => p.median_price), dots: true }],
    tooltip: (i) => [lab[i], [["c1", "Median price", price(t.points[i].median_price)], [null, "Products", t.points[i].products.toLocaleString()]]],
  });
  lines(hosts.labels, {
    label: "Limited and seasonal products per snapshot", labels: lab, height: 220,
    series: [{ cls: "s1", values: snaps.map((s) => s.limited), dots: true }, { cls: "s2", values: snaps.map((s) => s.seasonal), dots: true }],
    tooltip: (i) => [lab[i], snaps[i].limited == null ? [[null, "Labels", "not captured"]] : [["c1", "Limited Time and Limited", String(snaps[i].limited)], ["c2", "Seasonal", String(snaps[i].seasonal)]]],
  });
  if (lb) {
    const rows = lb.by_aisle.slice(0, 12);
    columns(lbHost, {
      label: "Labeled products per aisle", labels: rows.map((r) => { const a = r.aisle.replace(/ (&|and) .*|, .*/, ""); return a.length > 13 ? `${a.slice(0, 12)}…` : a; }), height: 240, stacked: true,
      series: [["Limited Time", "c1"], ["Limited", "c2"], ["Seasonal", "c3"]].map(([k, cls]) => ({ cls, values: rows.map((r) => r[k] || 0) })),
      tooltip: (i) => [rows[i].aisle, [["c1", "Limited Time", String(rows[i]["Limited Time"] || 0)], ["c2", "Limited", String(rows[i].Limited || 0)],
        ["c3", "Seasonal", String(rows[i].Seasonal || 0)], [null, "All", String(rows[i].total)]]],
    });
  }
  const mLabels = months.map((m) => at(`${m.month}-15`).toLocaleDateString(undefined, { month: "short", year: "2-digit" }));
  const monthSection = (sec) => months.map((m) => Object.entries(m.sections).filter(([k]) => sectionOf(k) === sec).reduce((a, [, v]) => a + v, 0));
  columns(lHost, {
    label: "Products first published per month, by section", labels: mLabels, height: 240, stacked: true,
    series: SECTIONS.map(([n, cls]) => ({ cls, values: monthSection(n) })),
    tooltip: (i) => [mLabels[i] + (i === months.length - 1 ? " (so far)" : ""), [...SECTIONS.map(([n, cls]) => [cls, n, String(monthSection(n)[i])]), [null, "All", String(months[i].total)]]],
  });
  const years = Object.entries(launches.by_year);
  hbars(yearHost, years.map(([y, n]) => ({ label: y, value: n, text: n.toLocaleString() })), { label: "Still-listed products by year first published", labelWidth: 56, valueWidth: 60 });
  hbars(aisleHost, launches.aisles_last_year.map(([a, n]) => ({ label: a, value: n, text: String(n) })), { label: "Last 12 months' launches by aisle", labelWidth: 170, valueWidth: 40 });
}
