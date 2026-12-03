// Planner tab: plan a monthly budget, and recurring charges.

import * as Charts from "../ui/charts.js";
import { api } from "../core/api.js";
import { $, h, storageGet, storageSet } from "../core/dom.js";
import { dayLabel, fmt, fmt0, fromDisplay, hoursMode, hourValue, monthLabel, toDisplay } from "../core/format.js";
import { go, txHash } from "../core/router.js";
import { state } from "../core/state.js";
import { amountCell, card, cardHead, clickRow, control, fillTable, segmented, setAmount, showMessage } from "../ui/components.js";
import { makeSortable } from "../ui/sort.js";

const PLAN_KEY = "finances.plan.v1";
const PLAN_INCOME_KEY = "finances.planIncome.v1";

export async function renderPlanner(section) {
  const view = $("view-planner");
  const p = state.planner;
  const data = await api("/api/planner", { lookback: p.lookback });
  const overrides = storageGet(PLAN_KEY, {});
  let income = storageGet(PLAN_INCOME_KEY, null);
  if (income == null) income = Math.round(data.avg_income);

  const suggestion = (c) => {
    const base = { average: c.average, median: c.median, last: c.last_month, max: c.max }[p.basis] || 0;
    const v = Math.max(0, base);
    if (!p.round) return Math.round(v * 100) / 100;
    if (hoursMode()) return Math.ceil(v / hourValue() / 0.5) * 0.5 * hourValue();  // half hours
    return Math.ceil(v / 5) * 5;
  };
  const planFor = (c) => (overrides[c.id] != null ? overrides[c.id] : suggestion(c));
  const allCats = data.groups.flatMap((g) => g.categories);

  // --- summary + allocation (updated live while typing) ---
  const incomeInput = h("input", { type: "number", min: "0", step: hoursMode() ? "1" : "50", value: String(toDisplay(income)), "aria-label": `Expected monthly income${hoursMode() ? " in hours" : ""}`, class: "money-input" });
  const sumPlanned = h("span", { class: "value" });
  const sumLeft = h("span", { class: "value" });
  const sumVsAssigned = h("span", { class: "value" });
  const leftSub = h("span", { class: "sub" });
  const allocation = h("div");
  const summary = h("section", { class: "tiles" },
    h("div", { class: "tile", "data-hint": "plan_income", tabindex: "0" }, h("span", { class: "label" }, "Expected monthly income"), incomeInput,
      h("span", { class: "sub" }, `Your ${data.months.length}-month average is ${fmt0(data.avg_income)}. `,
        h("button", { type: "button", class: "link small", onclick: () => { storageSet(PLAN_INCOME_KEY, null); renderPlanner(); } }, "Use it"))),
    h("div", { class: "tile", "data-hint": "plan_total", tabindex: "0" }, h("span", { class: "label" }, "Planned per month"), sumPlanned, h("span", { class: "sub" }, `You've typically spent ${fmt0(data.avg_spending)} and invested ${fmt0(data.avg_invested)}`)),
    h("div", { class: "tile", "data-hint": "plan_left", tabindex: "0" }, h("span", { class: "label" }, "Left over"), sumLeft, leftSub),
    h("div", { class: "tile", "data-hint": "plan_vs_assigned", tabindex: "0" }, h("span", { class: "label" }, "Plan vs assigned this month"), sumVsAssigned, h("span", { class: "sub" }, "how much more you'd need to assign")));

  const groupColors = new Map(data.groups.map((g, i) => [g.name, i < 7 ? `c${i + 1}` : "c8"]));
  const recompute = () => {
    const planned = allCats.reduce((a, c) => a + planFor(c), 0);
    const assigned = allCats.reduce((a, c) => a + c.assigned, 0);
    const left = income - planned;
    setAmount(sumPlanned, planned, fmt0);
    setAmount(sumLeft, left, fmt0);
    sumLeft.className = `value ${left < 0 ? "neg" : "pos"}`;
    leftSub.textContent = income > 0 ? `${Math.round((left / income) * 100)}% of income ${left < 0 ? "over plan" : "unplanned"}` : "";
    setAmount(sumVsAssigned, planned - assigned, fmt0);
    const byGroup = new Map();
    for (const g of data.groups) {
      const total = g.categories.reduce((a, c) => a + planFor(c), 0);
      const cls = groupColors.get(g.name);
      const key = cls === "c8" ? "Other groups" : g.name;
      byGroup.set(key, { label: key, cls, value: (byGroup.get(key)?.value || 0) + total });
    }
    Charts.stack(allocation, [...byGroup.values()], income, { freeLabel: "Left over" });
    for (const g of data.groups) {
      const cell = view.querySelector(`[data-group-total="${CSS.escape(g.name)}"]`);
      if (cell) cell.textContent = fmt0(g.categories.reduce((a, c) => a + planFor(c), 0));
    }
  };
  incomeInput.addEventListener("input", () => {
    income = fromDisplay(Number(incomeInput.value) || 0);
    storageSet(PLAN_INCOME_KEY, income);
    recompute();
  });

  const controls = h("div", { class: "controls" },
    control("Look back", segmented([[3, "3 mo"], [6, "6 mo"], [12, "12 mo"]], p.lookback, (v) => { p.lookback = v; renderPlanner(); }, "Look back")),
    control("Suggest from", segmented([["average", "Average"], ["median", "Typical"], ["last", "Last month"], ["max", "Highest"]], p.basis, (v) => { p.basis = v; renderPlanner(); }, "Suggestion basis")),
    h("label", { class: "control check" }, Object.assign(h("input", { type: "checkbox" }), { checked: p.round, onchange: (e) => { p.round = e.target.checked; renderPlanner(); } }), hoursMode() ? " Round up to ½ hour" : " Round up to $5"),
    h("div", { class: "control-buttons" },
      h("button", { type: "button", onclick: () => { storageSet(PLAN_KEY, {}); renderPlanner(); } }, "Reset my edits"),
      h("button", { type: "button", onclick: (e) => copyPlan(e.target) }, "Copy plan as text")));

  // --- table ---
  const table = h("table", { class: "planner" });
  table.append(h("thead", {}, h("tr", {},
    h("th", {}, "Category"), h("th", { class: "num", "data-hint": "col_assigned", tabindex: "0" }, "Assigned now"), h("th", { class: "num", "data-hint": "col_spent", tabindex: "0" }, "Spent so far"),
    h("th", { class: "num", "data-hint": "col_last", tabindex: "0" }, "Last month"), h("th", { class: "num", "data-hint": "col_average", tabindex: "0" }, "Average"), h("th", { class: "num", "data-hint": "col_typical", tabindex: "0" }, "Typical"),
    h("th", { class: "num", "data-hint": "col_highest", tabindex: "0" }, "Highest"), h("th", { class: "num", "data-hint": "col_plan", tabindex: "0" }, "Your plan"), h("th", { class: "num", "data-hint": "col_plan_diff", tabindex: "0" }, "Plan − assigned"))));
  const body = h("tbody");
  for (const g of data.groups) {
    body.append(h("tr", { class: "group-row" },
      h("th", { colspan: "7", scope: "colgroup" }, h("i", { class: `swatch ${groupColors.get(g.name)}`, "aria-hidden": "true" }), g.name),
      h("td", { class: "num", "data-group-total": g.name }), h("td")));
    for (const c of g.categories) {
      const input = h("input", { type: "number", min: "0", step: hoursMode() ? "0.5" : "5", class: "money-input" + (overrides[c.id] != null ? " edited" : ""), value: String(toDisplay(planFor(c))), "aria-label": `Plan for ${c.name}` });
      const diffCell = h("td", { class: "num" });
      const planCell = h("td", { class: "num" }, input);
      const updateDiff = () => {
        const diff = planFor(c) - c.assigned;
        planCell.dataset.sort = planFor(c);
        diffCell.dataset.sort = diff;
        diffCell.textContent = Math.abs(diff) < 0.5 ? "—" : `${diff > 0 ? "+" : "−"}${fmt0(Math.abs(diff))}`;
        diffCell.className = `num ${diff > 0.5 ? "warn-text" : "muted"}`;
      };
      input.addEventListener("input", () => {
        const v = Number(input.value);
        if (input.value === "" || isNaN(v)) delete overrides[c.id]; else overrides[c.id] = Math.max(0, fromDisplay(v));
        input.classList.toggle("edited", overrides[c.id] != null);
        storageSet(PLAN_KEY, overrides);
        updateDiff();
        recompute();
      });
      updateDiff();
      body.append(h("tr", {},
        h("td", { class: "wrap" },
          h("button", { type: "button", class: "link", onclick: () => go(`#category/${c.id}`) }, c.name),
          c.hidden ? h("span", { class: "tag" }, "hidden") : null,
          c.is_investing ? h("span", { class: "tag" }, "saving") : null,
          c.goal_under_funded ? h("span", { class: "tag", title: "YNAB goal amount still needed this month" }, `goal needs ${(c.goal_under_funded < 10 ? fmt : fmt0)(c.goal_under_funded)}`) : null),
        amountCell(c.assigned), amountCell(c.spent_this_month), amountCell(c.last_month),
        h("td", { class: `num ${p.basis === "average" ? "basis" : ""}`, "data-sort": c.average, title: `${c.months_with_spending} of ${data.months.length} months had spending` }, fmt(c.average)),
        h("td", { class: `num ${p.basis === "median" ? "basis" : ""}`, "data-sort": c.median }, fmt(c.median)),
        h("td", { class: `num ${p.basis === "max" ? "basis" : ""}`, "data-sort": c.max }, fmt(c.max)),
        planCell, diffCell));
    }
  }
  table.append(body);
  makeSortable(table, "planner");  // sorts within each group

  const first = data.months[0], last = data.months[data.months.length - 1];
  const range = first ? `${monthLabel(first, { month: "short", year: "numeric" })} – ${monthLabel(last, { month: "short", year: "numeric" })}` : "no complete months yet";
  const lo = data.leftover;
  const leftoverNote = lo && lo.category
    ? h("p", { class: "muted small" }, `Your “${lo.category}” category (where you park leftover money) isn't part of the plan` +
        (lo.balance_now ? `; it currently holds ${fmt(lo.balance_now)}.` : "."))
    : null;
  const planCard = card(
    cardHead("Plan your monthly budget",
      `Suggestions come from what each category actually used (YNAB activity) in ${range}. Type over any amount to make it yours; edits are saved in this browser. Nothing is sent to YNAB.`),
    controls, allocation, h("div", { class: "table-wrap" }, table), leftoverNote);

  const rec = data.recurring;
  const recTable = h("table");
  fillTable(recTable, [["Payee"], ["Category"], ["Typical", "num"], ["Last charge"], ["Next expected"], ["Months seen", "num"], ["Per year", "num"]],
    rec.items.map((r) => clickRow([
      h("td", { class: "wrap" }, r.payee,
        r.price_change ? h("span", { class: `tag ${r.price_change.to > r.price_change.from ? "warn-tag" : ""}` },
          `${r.price_change.to > r.price_change.from ? "up" : "down"} from ${fmt(r.price_change.from)} to ${fmt(r.price_change.to)}`) : null),
      h("td", { class: "wrap" }, r.category || "—"),
      h("td", { class: "num", "data-sort": r.typical }, fmt(r.typical)),
      h("td", { "data-sort": r.last_date }, dayLabel(r.last_date)),
      h("td", { "data-sort": r.next_expected }, dayLabel(r.next_expected)),
      h("td", { class: "num", "data-sort": r.months_seen }, `${r.months_seen} of ${rec.window_months + 1}`),
      h("td", { class: "num", "data-sort": r.yearly }, fmt0(r.yearly))], () => go(txHash({ payee_id: r.payee_id })), "See every charge from this payee")),
    "No recurring charges detected.", "recurring");
  const recCard = h("section", { class: "card", id: "recurring" },
    cardHead("Recurring charges", `Payees that charged a similar amount about once a month in the last ${rec.window_months} months: about ${fmt0(rec.monthly_total)}/month, ${fmt0(rec.monthly_total * 12)}/year. Click one to see every charge.`),
    h("div", { class: "table-wrap" }, recTable));

  view.replaceChildren(summary, planCard, recCard);
  recompute();
  if (section && $(section)) $(section).scrollIntoView({ behavior: "smooth", block: "start" });

  function copyPlan(button) {
    const lines = [`Monthly plan (income ${fmt0(income)})`, ""];
    for (const g of data.groups) {
      lines.push(g.name);
      for (const c of g.categories) lines.push(`  ${c.name}: ${fmt0(planFor(c))}`);
    }
    const planned = allCats.reduce((a, c) => a + planFor(c), 0);
    lines.push("", `Total planned: ${fmt0(planned)}`, `Left over: ${fmt0(income - planned)}`);
    navigator.clipboard.writeText(lines.join("\n")).then(
      () => { button.textContent = "Copied"; setTimeout(() => { button.textContent = "Copy plan as text"; }, 1500); },
      () => showMessage("Couldn't access the clipboard in this browser.", true));
  }
}
