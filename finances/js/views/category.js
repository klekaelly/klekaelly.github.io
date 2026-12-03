// Categories tab: one category in depth.

import * as Charts from "../ui/charts.js";
import { api, ensureMeta } from "../core/api.js";
import { $, h } from "../core/dom.js";
import { dayLabelYear, fmt, fmt0, monthBounds, monthLabel, monthLong, pct, shortMonths } from "../core/format.js";
import { go, txHash } from "../core/router.js";
import { state } from "../core/state.js";
import { amountCell, card, cardHead, control, fillTable, legend, segmented, tagClass, tile } from "../ui/components.js";

export async function renderCategory(id) {
  const view = $("view-category");
  const meta = await ensureMeta();
  const c = state.category;
  if (!id && !c.id && !state.topCategoryId) {
    const recent = await api("/api/trends", { months: 3 });
    state.topCategoryId = recent.rows.find((r) => r.id)?.id || null;
  }
  c.id = id || c.id || state.topCategoryId || meta.categories[0]?.id;
  if (!c.id) { view.replaceChildren(card(h("p", {}, "No categories yet."))); return; }
  if (!id) history.replaceState(null, "", `#category/${c.id}`);

  const [d, tx] = await Promise.all([
    api("/api/category", { id: c.id, months: c.months }),
    api("/api/transactions", { category_id: c.id, limit: 15 }),
  ]);

  const select = h("select", { "aria-label": "Category" });
  const groups = new Map();
  for (const cat of meta.categories) {
    if (!groups.has(cat.group)) groups.set(cat.group, h("optgroup", { label: cat.group || "Other" }));
    groups.get(cat.group).append(h("option", { value: cat.id, selected: cat.id === c.id ? "" : null }, cat.name + (cat.hidden ? " (hidden)" : "")));
  }
  select.append(...groups.values());
  select.addEventListener("change", () => go(`#category/${select.value}`));

  const controls = h("div", { class: "controls" },
    control("Category", select),
    control("Range", segmented([[6, "6 mo"], [12, "12 mo"], [24, "24 mo"], [0, "All"]], c.months, (v) => { c.months = v; renderCategory(c.id); }, "Range")));

  const st = d.stats, cat = d.category;
  const goal = cat.goal_target ? `Goal target ${fmt(cat.goal_target)}${cat.goal_under_funded ? `, ${fmt(cat.goal_under_funded)} still needed this month` : ""}` : null;
  const tiles = h("section", { class: "tiles" },
    tile("Spent this month", fmt(st.this_month), { hint: "cat_this_month", amount: st.this_month, sub: st.assigned_now ? `of ${fmt(st.assigned_now)} assigned` : "nothing assigned" }),
    tile("Available now", fmt(st.available_now), { hint: "cat_available", amount: st.available_now, valueCls: st.available_now < 0 ? "neg" : "" }),
    tile("Last month", fmt(st.last_month), { hint: "cat_last_month", amount: st.last_month }),
    tile("Monthly average", fmt(st.average), { hint: "cat_average", amount: st.average, sub: `${st.months_with_spending} of ${st.full_months} months had spending` }),
    tile("Typical (median)", fmt(st.median), { hint: "cat_median", amount: st.median }),
    tile("Highest month", st.highest ? fmt(st.highest.spent) : "—", { hint: "cat_highest", amount: st.highest ? st.highest.spent : null, sub: st.highest ? monthLabel(st.highest.month, { month: "short", year: "numeric" }) : null }),
    tile("Trend", st.trend_pct == null ? "—" : pct(st.trend_pct), { hint: "cat_trend", valueCls: st.trend_pct > 5 ? "neg" : st.trend_pct < -5 ? "pos" : "", sub: "last 3 months against the 3 before" }));

  // How often spending went past what was assigned that month (complete months only).
  const done = d.series.filter((m) => !m.partial);
  const over = done.filter((m) => m.spent > m.assigned + 0.005).length;
  const overNote = !done.length ? "" : over ? `Spent more than was assigned in ${over} of ${done.length} complete months.` : `Never spent more than was assigned in ${done.length} complete months.`;
  // Tagged spending (YNAB flags) is stacked on the rest of each month's column, in the tag's own color.
  const tags = d.tags.filter((t) => t.total > 0).sort((a, b) => b.total - a.total);
  const untagged = d.series.map((s, i) => Math.round((s.spent - tags.reduce((a, t) => a + t.values[i], 0)) * 100) / 100);
  const rangeSpent = d.series.reduce((a, s) => a + s.spent, 0);
  const noted = rangeSpent > 0 ? tags.filter((t) => t.total / rangeSpent >= 0.01) : [];
  const tagNote = noted.length
    ? " " + noted.map((t) => `${t.name} was ${fmt0(t.total)} (${Math.round((t.total / rangeSpent) * 100)}%)`).join(", ") + " of the spending in this range."
    : "";
  const chart = h("div", { class: "chart" });
  const payeeChart = h("div", { class: "chart" });
  const txTable = h("table");
  view.replaceChildren(
    card(h("div", { class: "card-head" },
      h("div", {}, h("h2", { class: "big" }, cat.name), h("p", { class: "muted small" }, [cat.group, cat.hidden ? "Hidden in YNAB" : null, goal].filter(Boolean).join(". "))),
      h("div", { class: "head-controls" }, controls))),
    tiles,
    card(h("div", { class: "card-head" },
      h("div", {}, h("h2", { "data-hint": "spent_vs_assigned", tabindex: "0" }, "Spent and assigned by month"),
        h("p", { class: "muted small" }, overNote + tagNote + " Click a month for its transactions.")),
      legend([...(tags.length ? [["c1", "Not tagged"], ...tags.map((t) => [tagClass(t.color, meta.tags), t.name])] : [["s1", "Spent"]]), ["target-swatch", "Assigned"], ...(st.average > 0 ? [["ref-swatch", `Average ${fmt0(st.average)}`]] : [])])), chart),
    h("div", { class: "grid-2" },
      card(cardHead("Who it went to", "The biggest payees in this category over the range. Click one for its transactions."), payeeChart),
      card(h("div", { class: "card-head" }, h("h2", {}, "Recent transactions"),
        h("a", { href: txHash({ category_id: c.id }), class: "small" }, `All ${tx.count.toLocaleString()} transactions`)),
        h("div", { class: "table-wrap" }, txTable))));

  const labels = shortMonths(d.series);
  Charts.columns(chart, {
    label: `${cat.name} spending by month`,
    labels: d.series.map((s, i) => labels[i] + (s.partial ? "*" : "")),
    series: [tags.length
      ? { name: "Spent", parts: [{ cls: "c1", values: untagged }, ...tags.map((t) => ({ cls: tagClass(t.color, meta.tags), values: t.values }))] }
      : { name: "Spent", cls: "s1", values: d.series.map((s) => s.spent) }],
    targets: { values: d.series.map((s) => s.assigned) },
    refLine: st.average > 0 ? { value: st.average } : null,
    tooltip: (i) => {
      const s = d.series[i];
      return [monthLong(s.month) + (s.partial ? " (so far)" : ""), [
        ...(tags.length ? [["c1", "Not tagged", fmt(untagged[i])], ...tags.map((t) => [tagClass(t.color, meta.tags), t.name, fmt(t.values[i])])] : []),
        [tags.length ? null : "s1", "Spent", fmt(s.spent)], ["target-swatch", "Assigned", fmt(s.assigned)], [null, s.partial ? "Available now" : "Available at month end", fmt(s.available)]]];
    },
    onClick: (i) => go(txHash({ category_id: c.id, ...monthBounds(d.series[i].month) })),
  });
  Charts.bars(payeeChart, d.payees.map((p) => ({ label: p.payee, value: p.spent, id: p.payee_id, tip: [[null, `${p.count} transaction${p.count === 1 ? "" : "s"}`, fmt(p.spent)]] })), {
    label: "Top payees",
    empty: "No spending in this range.",
    onClick: (p) => go(txHash({ category_id: c.id, payee_id: p.id || undefined })),
  });
  fillTable(txTable, [["Date"], ["Payee"], ["Amount", "num"]],
    tx.rows.map((r) => h("tr", {}, h("td", { "data-sort": r.date }, dayLabelYear(r.date)), h("td", { class: "wrap" }, r.payee || "—", r.memo ? h("span", { class: "sub" }, r.memo) : null), amountCell(r.amount))),
    "No transactions in this category.", "category-recent");
}
