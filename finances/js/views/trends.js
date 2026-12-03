// Trends tab: spending heatmap, money left over, savings rate.

import * as Charts from "../ui/charts.js";
import { api } from "../core/api.js";
import { $, debounce, h } from "../core/dom.js";
import { fmt, fmt0, fmtCompact, monthBounds, monthLong, pct, shortMonths } from "../core/format.js";
import { go, txHash } from "../core/router.js";
import { state } from "../core/state.js";
import { amountCell, card, cardHead, control, fillTable, legend, segmented, tile } from "../ui/components.js";
import { makeSortable } from "../ui/sort.js";

export async function renderTrends() {
  const view = $("view-trends");
  const t = state.trends;
  const data = await api("/api/trends", { months: t.months, level: t.level });
  const labels = shortMonths(data.months);
  const s = data.summary;

  let rows = data.rows;
  if (t.level === "category" && t.group) rows = rows.filter((r) => r.group_id === t.group.id);
  const needle = t.filter.trim().toLowerCase();
  if (needle) rows = rows.filter((r) => r.name.toLowerCase().includes(needle) || (r.group || "").toLowerCase().includes(needle));

  const filterInput = h("input", { type: "search", placeholder: t.level === "tag" ? "Filter tags…" : "Filter categories…", value: t.filter, "aria-label": "Filter" });
  filterInput.addEventListener("input", debounce(() => { t.filter = filterInput.value; renderTrends().then(() => {
    const el = $("view-trends").querySelector('input[type="search"]'); el.focus(); el.setSelectionRange(el.value.length, el.value.length);
  }); }, 250));

  const controls = h("div", { class: "controls" },
    control("Range", segmented([[6, "6 mo"], [12, "12 mo"], [24, "24 mo"], [0, "All"]], t.months, (v) => { t.months = v; renderTrends(); }, "Range")),
    control("Show", segmented([["category", "Categories"], ["group", "Groups"], ["tag", "Tags"]], t.level, (v) => { t.level = v; t.group = null; renderTrends(); }, "Level")),
    control("Shade against", segmented([[false, "The whole table"], [true, "Each row"]], t.perRow, (v) => { t.perRow = v; renderTrends(); }, "Color scale")),
    control("Filter", filterInput),
    t.group ? h("button", { type: "button", class: "chip", title: "Show every group again", onclick: () => { t.group = null; renderTrends(); } }, `Only ${t.group.name}: show all`) : null);

  const heat = h("div");
  const visibleTotals = labels.map((_, i) => rows.reduce((a, r) => a + r.values[i], 0));
  const partial = data.months.map((m) => m.partial);
  const footer = h("tr", {},
    h("th", { class: "sticky row-head", scope: "row" }, "Total shown"),
    visibleTotals.map((v, i) => h("td", { class: "num total-cell" + (partial[i] ? " partial" : "") }, fmtCompact(v))),
    h("td", { class: "num total-cell" }, fmt0(rows.reduce((a, r) => a + r.average, 0))), h("td"));

  const card1 = card(
    cardHead("Spending by month", t.level === "tag"
      ? "What each tag from YNAB cost, month by month, across every category it was used in. Only tagged spending is shown. Click a tag or a cell for its transactions."
      : `What each category cost, month by month. Click a name to explore it${t.level === "group" ? " (opens its categories)" : ""}, or a cell for its transactions.`),
    controls, heat);
  const full = data.months.map((m) => !m.partial);

  const nettiles = h("section", { class: "tiles" },
    tile("Income in an average month", fmt0(s.avg_income), { hint: "avg_income", amount: s.avg_income, sub: `over ${s.full_months} complete months` }),
    tile("Spending", fmt0(s.avg_spending), { hint: "avg_spending", amount: s.avg_spending }),
    tile("Invested", fmt0(s.avg_invested), { hint: "avg_invested", amount: s.avg_invested, sub: `you ${fmt0(s.avg_invested_you)}, payroll ${fmt0(s.avg_invested_payroll)}, employer ${fmt0(s.avg_invested_employer)}` }),
    tile("Savings rate", s.savings_rate == null ? "—" : `${Math.round(s.savings_rate)}%`, { hint: "savings_rate", valueCls: s.savings_rate < 0 ? "neg" : "", sub: "counting paycheck contributions" }));

  const hinted = (title, hint) => h("h2", { "data-hint": hint, tabindex: "0" }, title);
  const head = (title, hint, subtitle, legendItems) => h("div", { class: "card-head" },
    h("div", {}, hinted(title, hint), subtitle ? h("p", { class: "muted small" }, subtitle) : null),
    legendItems ? legend(legendItems) : null);
  const netChart = h("div", { class: "chart" });
  const kept = full.filter((isFull, i) => isFull && data.net[i] >= 0).length;
  const card2 = card(head("Left over each month", "leftover_chart",
    s.full_months ? `In the black ${kept} of ${s.full_months} complete months. Click a month for its transactions.` : "Click a month for its transactions.",
    [["s1", "Left over"], ["neg-swatch", "Overspent"], ...(s.full_months ? [["ref-swatch", `Average ${fmt0(s.avg_net)}`]] : [])]), netChart);
  const rateChart = h("div", { class: "chart" });
  const card3 = card(head("Savings rate", "savings_chart", "The share of what you earned that you kept. The current month is left out.",
    [["line-swatch s1", "3 months together"], ["line-swatch s1 thin", "Each month"], ...(s.savings_rate == null ? [] : [["ref-swatch", `Whole period ${Math.round(s.savings_rate)}%`]])]), rateChart);
  const investChart = h("div", { class: "chart" });
  const card4 = card(head("Invested each month", "invested_chart", "New money into investment accounts, by where it came from.",
    [["s3", "You"], ["s4", "Payroll (401k, HSA)"], ["s5", "Employer"]]), investChart);

  // The three money charts as one table: exact figures, and a way in that doesn't depend on color.
  const moneyTable = h("table");
  card4.append(h("details", {}, h("summary", {}, "Show these months as a table"), h("div", { class: "table-wrap" }, moneyTable)));
  view.replaceChildren(card1, nettiles, h("div", { class: "grid-2" }, card2, card3), card4);
  fillTable(moneyTable, [["Month"], ["Take-home", "num"], ["Spending", "num"], ["Left over", "num"], ["Savings rate", "num"], ["Invested: you", "num"], ["Payroll", "num"], ["Employer", "num"]],
    data.months.map((m, i) => h("tr", {},
      h("td", { "data-sort": m.month }, monthLong(m.month) + (m.partial ? " (so far)" : "")),
      amountCell(data.income[i]), amountCell(data.totals[i]), amountCell(data.net[i]),
      h("td", { class: "num", "data-sort": full[i] && data.savings_rate[i] != null ? data.savings_rate[i] : "" }, full[i] && data.savings_rate[i] != null ? `${Math.round(data.savings_rate[i])}%` : "—"),
      amountCell(data.invested_by_source.you[i]), amountCell(data.invested_by_source.payroll[i]), amountCell(data.invested_by_source.employer[i]))),
    "", "trends-money");

  Charts.heatmap(heat, {
    cols: labels,
    partial,
    rows: rows.map((r) => ({ ...r, label: r.name, sub: t.level === "category" && !t.group ? r.group : null })),
    perRow: t.perRow,
    firstHeader: { group: "Group", tag: "Tag" }[t.level] || "Category",
    onRow: (r) => {
      if (t.level === "tag") go(txHash({ kind: "spending", tag: r.id }));
      else if (t.level === "group") { t.group = { id: r.id, name: r.name }; t.level = "category"; renderTrends(); }
      else if (r.id) go(`#category/${r.id}`);
    },
    onCell: (r, ci) => {
      const b = monthBounds(data.months[ci].month);
      if (t.level === "tag") go(txHash({ kind: "spending", tag: r.id, ...b }));
      else if (t.level === "group") { t.group = { id: r.id, name: r.name }; t.level = "category"; renderTrends(); }
      else go(txHash({ kind: "spending", category_id: r.id || undefined, ...b }));
    },
    cellTip: (r, ci) => {
      const v = r.values[ci];
      const vsAvg = r.average > 0 ? (v - r.average) / r.average * 100 : null;
      return [`${r.name}, ${monthLong(data.months[ci].month)}${data.months[ci].partial ? " (so far)" : ""}`, [
        [null, "Spent", fmt(v)], [null, "Monthly average", fmt(r.average)],
        [null, "Against average", data.months[ci].partial ? "month in progress" : pct(vsAvg)]]];
    },
    extraCols: [
      { header: "Avg / mo", hint: "heat_avg", cell: (r) => h("td", { class: "num", "data-sort": r.average }, fmt0(r.average)) },
      { header: "Trend", hint: "heat_trend", cell: (r) => trendCell(r.trend_pct) },
    ],
    footer,
  });

  const heatTable = heat.querySelector("table");
  if (heatTable) makeSortable(heatTable, `heatmap-${t.level}`);

  const monthTitle = (i) => monthLong(data.months[i].month) + (data.months[i].partial ? " (so far)" : "");
  const bySource = data.invested_by_source;
  Charts.columns(netChart, {
    label: "Income minus spending by month",
    labels: labels.map((l, i) => l + (partial[i] ? "*" : "")),
    series: [{ name: "Left over", cls: "s1", values: data.net }],
    classFor: (v) => (v >= 0 ? "s1" : "neg-fill"),
    refLine: s.full_months ? { value: s.avg_net } : null,
    tooltip: (i) => [monthTitle(i), [
      [null, "Take-home income", fmt(data.income[i])], [null, "Spending", fmt(data.totals[i])],
      [data.net[i] >= 0 ? "s1" : "neg-swatch", data.net[i] >= 0 ? "Left over" : "Overspent", fmt(Math.abs(data.net[i]))]]],
    onClick: (i) => go(txHash(monthBounds(data.months[i].month))),
  });
  const rates = data.savings_rate.map((v, i) => (full[i] ? v : null));
  const percent = (v) => (v == null ? "—" : `${Math.round(v)}%`);
  Charts.lines(rateChart, {
    label: "Savings rate by month, with a three-month rolling rate",
    labels,
    series: [
      { name: "3 months together", cls: "s1", values: data.savings_rate_3mo },
      { name: "Each month", cls: "s1", style: "thin", values: rates },
    ],
    refLine: s.savings_rate == null ? null : { value: s.savings_rate },
    yFormat: percent,
    tooltip: (i) => [monthLong(data.months[i].month), [
      ["line-swatch s1 thin", "This month", percent(rates[i])], ["line-swatch s1", "With the 2 before it", percent(data.savings_rate_3mo[i])]]],
  });
  Charts.columns(investChart, {
    label: "Money invested each month by source",
    labels: labels.map((l, i) => l + (partial[i] ? "*" : "")),
    height: 220,
    series: [{ name: "Invested", parts: [
      { cls: "s3", values: bySource.you }, { cls: "s4", values: bySource.payroll }, { cls: "s5", values: bySource.employer }] }],
    tooltip: (i) => [monthTitle(i), [
      ["s3", "From you", fmt(bySource.you[i])], ["s4", "From payroll", fmt(bySource.payroll[i])], ["s5", "From your employer", fmt(bySource.employer[i])],
      [null, "Invested in all", fmt(data.invested[i])]]],
    onClick: (i) => go(txHash({ kind: "investing", ...monthBounds(data.months[i].month) })),
  });
}

function trendCell(v) {
  if (v == null) return h("td", { class: "num muted", title: "Needs 6 complete months", "data-sort": "" }, "—");
  const up = v > 0;
  return h("td", { class: `num ${Math.abs(v) < 5 ? "muted" : up ? "neg" : "pos"}`, title: "Last 3 complete months vs the 3 before", "data-sort": v },
    `${Math.abs(v) < 5 ? "≈" : up ? "▲" : "▼"} ${Math.abs(Math.round(v))}%`);
}
