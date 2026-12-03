// Overview tab.

import * as Charts from "../ui/charts.js";
import { api } from "../core/api.js";
import { $, h } from "../core/dom.js";
import { dayLabel, fmt, fmt0, fmtCompact, monthBounds, monthLabel, monthLong, shortMonths } from "../core/format.js";
import { go, txHash } from "../core/router.js";
import { state } from "../core/state.js";
import { renderStatus } from "../features/sync.js";
import { renderInsights } from "./insights.js";
import { renderSuggestions } from "./suggestions.js";
import { amountCell, clickRow, fillTable, legend, segmented, setAmount } from "../ui/components.js";

export async function renderOverview(section) {
  const [data, insightData, suggestionData, pace, networth, overhead] = await Promise.all([
    api("/api/dashboard", { months: state.overviewMonths }),
    api("/api/insights"),
    api("/api/suggestions"),
    api("/api/pace"),
    api("/api/networth", { months: state.networthMonths }),
    api("/api/overhead"),
  ]);
  const o = data.overview;
  if (o.plan_name) { $("plan-name").textContent = o.plan_name; document.title = `${o.plan_name}: Finances`; }
  renderStatus(data.status);

  setAmount($("t-networth"), o.net_worth, fmt0);
  setAmount($("t-cash"), o.cash, fmt0);
  setAmount($("t-debt"), o.debt, fmt0);
  $("t-debt").classList.toggle("neg", o.debt < 0);
  setAmount($("t-rta"), o.ready_to_assign, fmt0);
  $("t-rta").classList.toggle("neg", o.ready_to_assign < 0);
  $("t-aom").textContent = o.age_of_money == null ? "—" : `${o.age_of_money} days`;

  const a = o.attention, notes = [];
  const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  if (a.overspent_categories) notes.push([`${count(a.overspent_categories, "category is", "categories are")} overspent this month`, "#planner"]);
  if (a.unapproved_transactions) notes.push([`${count(a.unapproved_transactions, "transaction is", "transactions are")} waiting for approval in YNAB`, null]);
  if (a.pending_matches) notes.push([`${count(a.pending_matches, "bank import is", "bank imports are")} waiting to be matched in YNAB, and not counted twice in the meantime`, null]);
  $("attention").replaceChildren(...notes.map(([n, link]) => link ? h("a", { href: link }, n) : h("span", {}, n)));
  $("attention").hidden = !notes.length;

  renderMonth(o, pace);
  renderOverhead(overhead);
  renderInsights(insightData.insights);
  renderSuggestions(suggestionData.suggestions);
  renderCashflow(data.cashflow, pace);
  renderNetworth(networth);
  renderTopCategories(data);
  renderBudget(data.budget);
  renderAccounts(data.accounts);
  renderUpcoming(data.upcoming);
  renderRecent(data.recent);

  if (section && $(section)) $(section).scrollIntoView({ behavior: "smooth", block: "start" });
}

// The top of the page: one sentence on how the month is going, a three-line statement, and the pace chart.
function renderMonth(o, p) {
  $("month-when").textContent = `${monthLabel(o.month, { month: "long" })}, day ${p.day} of ${p.days_in_month}`;
  const left = o.income_this_month - o.spending_this_month;
  setAmount($("t-income"), o.income_this_month);
  setAmount($("t-spending"), o.spending_this_month);
  setAmount($("t-left"), left);
  $("t-left").classList.toggle("neg", left < 0);

  const host = $("pace-chart");
  if (!p.typical.length) {
    $("month-statement").textContent = `${fmt0(p.spent_so_far)} spent so far`;
    $("pace-subtitle").textContent = "After one complete month of data, this compares your spending with a typical month.";
    $("pace-legend").replaceChildren();
    host.replaceChildren();
    return;
  }
  const diff = p.spent_so_far - p.typical_by_today;
  $("month-statement").textContent = Math.abs(diff) < 25 ? "Right on your usual spending pace"
    : `${fmt0(Math.abs(diff))} ${diff > 0 ? "ahead of" : "under"} your usual spending pace`;
  $("pace-subtitle").textContent =
    `A typical month has ${fmt0(p.typical_by_today)} spent by day ${p.day} (the middle of your last ${p.compare_months} months). ` +
    `If the rest of the month goes the usual way, it ends near ${fmt0(p.projected)}; a typical month ends at ${fmt0(p.typical_full_month)}.`;

  const days = Array.from({ length: p.days_in_month }, (_, i) => i + 1);
  const actual = days.map((d) => (d <= p.day ? p.actual[d - 1] : null));
  const unfinished = p.day < p.days_in_month;
  $("pace-legend").replaceChildren(...legend([["line-swatch s1", "This month"],
    ...(unfinished ? [["dash-swatch", "Rest of the month, if typical"]] : []), ["line-swatch muted-swatch", "Typical month"]]).childNodes);
  Charts.lines(host, {
    label: "Cumulative spending this month versus a typical month",
    labels: days.map(String),
    height: 290,
    series: [
      { name: "This month", cls: "s1", values: actual, endLabel: unfinished ? null : ["This month", fmtCompact(p.spent_so_far)] },
      ...(unfinished ? [{ name: "Heading for", cls: "s1", style: "dash", values: p.projection, endLabel: ["Heading for", fmtCompact(p.projected)] }] : []),
      { name: "Typical", cls: "muted-line", values: p.typical, endDot: false, endLabel: ["Typical", fmtCompact(p.typical_full_month)] },
    ],
    tooltip: (i) => [`Day ${i + 1}`, [
      i < p.day ? ["s1", "This month", fmt(actual[i])] : ["s1", "If the rest is typical", fmt(p.projection[i])],
      ["muted-swatch", "Typical by this day", fmt(p.typical[i])]]],
  });
}

// Overhead: every purchase paid off in daily slices (src/explore/overhead.py), bills underneath, take-home as the line to stay under.
function renderOverhead(oh) {
  const t = oh.today, now = oh.today_index, income = oh.daily_income;
  const total = oh.dates.map((_, i) => Math.round((oh.bills[i] + oh.spending[i]) * 100) / 100);
  $("overhead-title").textContent = `Overhead: ${fmt0(t.total)} a day`;
  const share = income > 0 ? ` That's ${Math.round((t.total / income) * 100)}% of the ${fmt0(income)} a day you take home.` : "";
  const ahead = oh.spending_paid_off
    ? ` Buy nothing more and your purchases are paid off on ${dayLabel(oh.spending_paid_off)}, leaving ${fmt0(oh.bills[oh.bills.length - 1])} a day of bills.`
    : "";
  $("overhead-subtitle").textContent = `${fmt0(t.spending)} of it is purchases and ${fmt0(t.bills)} is bills.${share}${ahead}`;
  $("overhead-legend").replaceChildren(...legend([["line-swatch s1", "Overhead"], ["dash-swatch", "If you buy nothing more"],
    ["bills-swatch", "Bills"], ["ref-swatch", `Take-home, ${fmt0(income)} a day`]]).childNodes);
  Charts.lines($("overhead-chart"), {
    label: "Overhead per day: purchases paid off in daily slices, with bills underneath",
    labels: oh.dates.map(dayLabel),
    height: 260,
    area: true,
    series: [
      { name: "Overhead", cls: "s1", values: total.map((v, i) => (i <= now ? v : null)) },
      { name: "If you buy nothing more", cls: "s1", style: "dash", values: total.map((v, i) => (i >= now ? v : null)) },
      { name: "Bills", cls: "muted-line", fill: "bills-fill", values: oh.bills, endDot: false },
    ],
    refLine: income > 0 ? { value: income } : null,
    tooltip: (i) => [dayLabel(oh.dates[i]) + (i === now ? " (today)" : i > now ? " (if you buy nothing more)" : ""), [
      ["s1", "Overhead", fmt(total[i])], [null, "Purchases", fmt(oh.spending[i])], ["bills-swatch", "Bills", fmt(oh.bills[i])]]],
  });
  const refunds = oh.paying_off.some((r) => r.refunded > 0);
  fillTable($("overhead-table"), [["Bought"], ["Payee"], ["Category"], ["Price", "num"], ...(refunds ? [["Paid back", "num"]] : []), ["Per day", "num"], ["Last day", "num"]],
    oh.paying_off.map((r) => h("tr", {}, h("td", { "data-sort": r.date }, dayLabel(r.date)), h("td", { class: "wrap" }, r.payee || "—"),
      h("td", { class: "wrap" }, r.category || "Uncategorized"), amountCell(r.amount),
      refunds ? (r.refunded > 0 ? amountCell(r.refunded) : h("td", { class: "num", "data-sort": 0 }, "—")) : null,
      amountCell(r.per_day), h("td", { class: "num", "data-sort": r.last_day }, dayLabel(r.last_day)))),
    "Nothing left to pay off.", "overhead");
}

function renderCashflow(rows, pace) {
  const host = $("cashflow-chart");
  if (!rows.length) { host.replaceChildren(h("p", { class: "empty-note" }, "No monthly data yet.")); return; }
  const done = rows.filter((r) => !r.partial);
  const mean = (key) => done.reduce((sum, r) => sum + r[key], 0) / (done.length || 1);
  $("cashflow-subtitle").textContent = done.length
    ? `Over the last ${done.length} complete month${done.length === 1 ? "" : "s"}: ${fmt0(mean("income"))} in and ${fmt0(mean("spending"))} out in an average month, ` +
      `${fmt0(Math.abs(mean("net")))} ${mean("net") >= 0 ? "kept" : "short"}. Click a month for its transactions.`
    : "The month so far. Click it for its transactions.";
  // Where this month's spending is heading, from the pace projection above.
  const heading = (r) => (r.partial && pace.projected != null && pace.projected > r.spending ? pace.projected : null);
  Charts.columns(host, {
    label: "Income and spending by month",
    labels: rows.map((r) => monthLabel(r.month) + (r.partial ? "*" : "")),
    series: [
      { name: "Income", cls: "s1", values: rows.map((r) => r.income) },
      { name: "Spending", cls: "s2", values: rows.map((r) => r.spending), projected: rows.map(heading) },
    ],
    tooltip: (i) => {
      const r = rows[i];
      const lines = [["s1", "Take-home income", fmt(r.income)], ["s2", "Spending", fmt(r.spending)]];
      if (heading(r)) lines.push(["ghost-swatch", "Heading for", fmt(heading(r))]);
      lines.push([null, r.partial ? "Left over so far" : "Left over", fmt(r.net)]);
      if (r.invested) lines.push([null, "Invested", fmt(r.invested)]);
      if (!r.partial) lines.push([null, "Savings rate", r.savings_rate == null ? "—" : `${Math.round(r.savings_rate)}%`]);
      return [monthLong(r.month) + (r.partial ? " (so far)" : ""), lines];
    },
    onClick: (i) => go(txHash(monthBounds(rows[i].month))),
  });
  fillTable($("cashflow-table"), [["Month"], ["Take-home", "num"], ["Spending", "num"], ["Left over", "num"], ["Invested: you", "num"], ["Payroll", "num"], ["Employer", "num"], ["Savings rate", "num"]],
    rows.map((r) => h("tr", {}, h("td", { "data-sort": r.month }, monthLabel(r.month, { month: "short", year: "numeric" }) + (r.partial ? " (so far)" : "")),
      amountCell(r.income), amountCell(r.spending), amountCell(r.net), amountCell(r.invested_you), amountCell(r.invested_payroll), amountCell(r.invested_employer),
      h("td", { class: "num", "data-sort": r.savings_rate ?? "" }, r.savings_rate == null ? "—" : `${Math.round(r.savings_rate)}%`))), "", "cashflow");
}

function renderNetworth(nw) {
  const host = $("networth-chart");
  const redraw = async () => renderNetworth(await api("/api/networth", { months: state.networthMonths }));
  $("networth-mode").replaceWith(Object.assign(segmented([["growth", "Growth"], ["total", "Total"]], state.networthMode,
    (v) => { state.networthMode = v; renderNetworth(nw); }, "What to plot"), { id: "networth-mode" }));
  $("networth-range").replaceWith(Object.assign(segmented([[12, "1 yr"], [24, "2 yr"], [0, "All"]], state.networthMonths,
    (v) => { state.networthMonths = v; redraw(); }, "Net worth range"), { id: "networth-range" }));
  const pts = nw.points, note = $("networth-note");
  if (pts.length < 2) { host.replaceChildren(h("p", { class: "empty-note" }, "Not enough history yet.")); note.hidden = true; return; }
  const since = monthLabel(pts[0].month, { month: "short", year: "numeric" });
  const real = nw.real_change, growth = state.networthMode === "growth";
  const added = Math.abs(nw.added_total) >= 1;
  $("networth-subtitle").textContent = growth
    ? `${real >= 0 ? "Up" : "Down"} ${fmt0(Math.abs(real))} since ${since} from saving, investing and the market.` +
      (added ? ` The ${fmt0(nw.added_total)} that arrived with accounts you added to YNAB isn't counted.` : "")
    : `${fmt0(pts[pts.length - 1].net_worth)} today.` +
      (added ? ` ${fmt0(nw.added_total)} of the rise since ${since} came with accounts you added to YNAB, not from growth.` : "");
  note.replaceChildren(h("span", { class: "marker-key" }), " An account was added to YNAB that month. Its starting balance isn't growth.");
  note.hidden = growth || !pts.some((p) => p.added.length);
  Charts.lines(host, {
    label: growth ? "Growth in net worth by month, leaving out accounts added along the way" : "Net worth by month",
    labels: shortMonths(pts),
    series: [{ name: growth ? "Growth" : "Net worth", cls: "s1", values: pts.map((p) => (growth ? p.growth : p.net_worth)) }],
    area: true,
    includeZero: growth,
    markers: growth ? [] : pts.map((p, i) => (p.added.length ? { index: i } : null)).filter(Boolean),
    tooltip: (i) => {
      const p = pts[i];
      const rows = growth ? [["s1", `Growth since ${since}`, fmt(p.growth)], [null, "Net worth", fmt(p.net_worth)]]
        : [["s1", "Net worth", fmt(p.net_worth)], [null, "Assets", fmt(p.assets)], [null, "Debts", fmt(p.debts)]];
      for (const acct of p.added) rows.push([null, `Added: ${acct.account}`, fmt(acct.amount)]);
      return [monthLong(p.month) + (p.partial ? " (today)" : " (month end)"), rows];
    },
  });
}

function renderTopCategories(data) {
  const rangeText = { 1: "This month so far", 3: "The last 3 months, including this one", 6: "The last 6 months, including this one", 12: "The last 12 months, including this one" };
  $("cat-subtitle").textContent = `${rangeText[data.category_months]}, by category. Click one to explore it.`;
  document.querySelectorAll("#cat-months button").forEach((b) => b.setAttribute("aria-pressed", String(Number(b.dataset.months) === data.category_months)));
  if (data.top_spending.length) state.topCategoryId = data.top_spending.find((r) => r.id)?.id || null;
  Charts.bars($("category-chart"), data.top_spending.map((r) => ({ label: r.category, value: r.spent, sub: r.group, id: r.id })), {
    label: "Top spending categories",
    empty: "No spending in this period.",
    onClick: (r) => (r.id ? go(`#category/${r.id}`) : go(txHash({ kind: "spending" }))),
  });
}

function renderBudget(b) {
  $("b-assigned").textContent = fmt(b.assigned);
  $("b-spent").textContent = fmt(b.spent);
  $("b-available").textContent = fmt(b.available);
  const byName = new Map((state.meta?.categories || []).map((c) => [c.name, c.id]));
  const link = (name) => byName.get(name);
  fillTable($("overspent-table"), [["Category"], ["Spent", "num"], ["Available", "num"]],
    b.overspent.map((r) => {
      const id = link(r.category);
      const cells = [h("td", { class: "wrap" }, r.category), amountCell(r.spent), amountCell(r.available)];
      return id ? clickRow(cells, () => go(`#category/${id}`), "Explore this category") : h("tr", {}, cells);
    }),
    "Nothing overspent.", "overspent");
  fillTable($("underfunded-table"), [["Category"], ["Still needed", "num"]],
    b.underfunded.map((r) => {
      const id = link(r.category);
      const cells = [h("td", { class: "wrap" }, r.category), amountCell(r.needed)];
      return id ? clickRow(cells, () => go(`#category/${id}`), "Explore this category") : h("tr", {}, cells);
    }),
    "All goals funded for this month.", "underfunded");
}

function renderAccounts(accounts) {
  const ids = new Map((state.meta?.accounts || []).map((a) => [a.name, a.id]));
  fillTable($("accounts-table"), [["Account"], ["Type"], ["Balance", "num"]],
    accounts.map((r) => clickRow([
      h("td", { class: "wrap" }, r.name, r.on_budget ? null : h("span", { class: "tag" }, "tracking"), r.import_error ? h("span", { class: "tag warn-tag" }, "import issue") : null),
      h("td", {}, r.type.replace(/([A-Z])/g, " $1").toLowerCase()),
      amountCell(r.balance)], () => go(txHash({ account_id: ids.get(r.name) })), "See this account's transactions")),
    "No open accounts.", "accounts");
}

function renderUpcoming(items) {
  fillTable($("upcoming-table"), [["Date"], ["Payee"], ["Repeats"], ["Amount", "num"]],
    items.map((r) => h("tr", {}, h("td", { "data-sort": r.date }, dayLabel(r.date)), h("td", { class: "wrap" }, r.payee || "—"),
      h("td", {}, r.frequency === "never" ? "once" : r.frequency.replace(/([A-Z0-9]+)/g, " $1").toLowerCase()), amountCell(r.amount))),
    "Nothing scheduled.", "upcoming");
}

function renderRecent(rows) {
  fillTable($("recent-table"), [["Date"], ["Payee"], ["Category"], ["Account"], ["Amount", "num"]],
    rows.map((r) => h("tr", {}, h("td", { "data-sort": r.date }, dayLabel(r.date)),
      h("td", { class: "wrap" }, r.payee || "—", r.approved ? null : h("span", { class: "tag" }, "unapproved")),
      h("td", { class: "wrap" }, r.category || "Uncategorized"), h("td", {}, r.account || "—"), amountCell(r.amount))),
    "No transactions yet.", "recent");
}

export function initOverview() {
  $("cat-months").addEventListener("click", async (e) => {
    const months = Number(e.target.dataset && e.target.dataset.months);
    if (!months || months === state.overviewMonths) return;
    state.overviewMonths = months;
    renderTopCategories(await api("/api/dashboard", { months }));
  });
}
