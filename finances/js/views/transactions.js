// Transactions tab: search, filter and group.

import { api, ensureMeta } from "../core/api.js";
import { $, debounce, h } from "../core/dom.js";
import { dayLabelYear, fmt, fromDisplay, hoursMode, isoDate, monthBounds, monthLabel, toDisplay, workLabel } from "../core/format.js";
import { go, txHash } from "../core/router.js";
import { setExcluded } from "../features/exclusions.js";
import { amountCell, card, cardHead, clickRow, control, fillTable, tagClass } from "../ui/components.js";
import { makeSortable } from "../ui/sort.js";

const KIND_LABELS = {
  spending: "Spending",
  income: "Income",
  investing: "Investing (contributions & withdrawals)",
  transfer: "Transfers between accounts",
  tracking: "Inside tracking accounts",
  starting_balance: "Starting balances",
  adjustment: "Balance adjustments",
  other: "Credit card payments",
};

const SORT_OPTIONS = [["date_desc", "Newest first"], ["date_asc", "Oldest first"], ["out", "Biggest money out"], ["in", "Biggest money in"],
  ["payee_asc", "Payee A–Z"], ["payee_desc", "Payee Z–A"], ["category_asc", "Category A–Z"], ["category_desc", "Category Z–A"],
  ["account_asc", "Account A–Z"], ["account_desc", "Account Z–A"]];
// Column header -> server sort for each direction (the list is paged, so it must be sorted on the server).
const HEADER_SORTS = {
  Date: { desc: "date_desc", asc: "date_asc" }, Amount: { desc: "in", asc: "out" },
  Payee: { asc: "payee_asc", desc: "payee_desc" }, Category: { asc: "category_asc", desc: "category_desc" },
  Account: { asc: "account_asc", desc: "account_desc" },
};
function currentHeaderSort(sort) {
  for (const [label, dirs] of Object.entries(HEADER_SORTS)) {
    for (const [dir, value] of Object.entries(dirs)) if (value === (sort || "date_desc")) return { label, dir };
  }
  return null;
}

const TX_FIELDS = ["q", "kind", "category_id", "account_id", "payee_id", "tag", "from", "to", "min", "max", "excluded", "group_by", "sort", "offset"];

function txParamsFromHash(arg) {
  const params = new URLSearchParams(arg || "");
  return Object.fromEntries(TX_FIELDS.map((f) => [f, params.get(f) || ""]));
}

export async function renderTransactions(arg) {
  const view = $("view-transactions");
  const meta = await ensureMeta();
  const f = txParamsFromHash(arg);

  const update = (changes, { resetOffset = true } = {}) => {
    Object.assign(f, changes);
    if (resetOffset && !("offset" in changes)) f.offset = "";
    history.replaceState(null, "", txHash(f));
    loadResults();
  };

  const input = (name, attrs) => {
    const el = h("input", { ...attrs, value: f[name] });
    el.addEventListener(attrs.type === "search" ? "input" : "change", debounce(() => update({ [name]: el.value.trim() }), attrs.type === "search" ? 300 : 0));
    return el;
  };
  const amountInput = (name, placeholder) => {
    const el = h("input", { type: "number", min: "0", step: hoursMode() ? "0.5" : "1", placeholder, class: "money-input",
      value: f[name] ? String(toDisplay(Number(f[name]))) : "", "aria-label": name === "min" ? "Minimum amount" : "Maximum amount" });
    el.addEventListener("change", () => {
      const v = Number(el.value);
      update({ [name]: el.value === "" || isNaN(v) ? "" : String(Math.round(fromDisplay(v) * 100) / 100) });
    });
    return el;
  };
  const select = (name, options, label) => {
    const el = h("select", { "aria-label": label }, options.map(([value, text, group]) =>
      group ? h("optgroup", { label: group }, text.map(([v, t]) => h("option", { value: v, selected: v === f[name] ? "" : null }, t)))
            : h("option", { value, selected: value === f[name] ? "" : null }, text)));
    el.addEventListener("change", () => update({ [name]: el.value }));
    return el;
  };

  const catGroups = new Map();
  for (const c of meta.categories) {
    if (!catGroups.has(c.group)) catGroups.set(c.group, []);
    catGroups.get(c.group).push([c.id, c.name]);
  }
  const today = new Date();
  const quick = [
    ["This month", isoDate(new Date(today.getFullYear(), today.getMonth(), 1)), isoDate(today)],
    ["Last month", isoDate(new Date(today.getFullYear(), today.getMonth() - 1, 1)), isoDate(new Date(today.getFullYear(), today.getMonth(), 0))],
    ["Last 3 months", isoDate(new Date(today.getFullYear(), today.getMonth() - 2, 1)), isoDate(today)],
    ["This year", `${today.getFullYear()}-01-01`, isoDate(today)],
    ["All time", "", ""],
  ];

  const form = h("div", { class: "filters" },
    control("Search", input("q", { type: "search", placeholder: "Payee, memo or category", "aria-label": "Search" })),
    control("Type", select("kind", [["", "All types"], ...Object.entries(KIND_LABELS)], "Type")),
    control("Category", select("category_id", [["", "All categories"], ...[...catGroups].map(([g, cats]) => [null, cats, g || "Other"])], "Category")),
    control("Account", select("account_id", [["", "All accounts"], ...meta.accounts.map((a) => [a.id, a.name + (a.closed ? " (closed)" : "")])], "Account")),
    control("Payee", select("payee_id", [["", "All payees"], ...meta.payees.map((p) => [p.id, p.name])], "Payee")),
    meta.tags.length ? control("Tag", select("tag", [["", "All tags"], ...meta.tags.map((t) => [t.color, t.name]), ["none", "No tag"]], "Tag")) : null,
    control("From", input("from", { type: "date", "aria-label": "From date" })),
    control("To", input("to", { type: "date", "aria-label": "To date" })),
    control(hoursMode() ? "Min (hours)" : "Min amount", amountInput("min", "0")),
    control(hoursMode() ? "Max (hours)" : "Max amount", amountInput("max", "any")),
    control("In charts", select("excluded", [["", "All transactions"], ["included", "Included"], ["excluded", "Left out of charts"]], "In charts")),
    control("Group by", select("group_by", [["", "Nothing (list)"], ["payee", "Payee"], ["category", "Category"], ["month", "Month"], ["account", "Account"], ...(meta.tags.length ? [["tag", "Tag"]] : [])], "Group by")),
    control("Sort", select("sort", SORT_OPTIONS, "Sort")));
  const quickRow = h("div", { class: "quick" },
    h("span", { class: "control-label" }, "Dates:"),
    quick.map(([label, from, to]) => h("button", { type: "button", class: f.from === from && f.to === to ? "active" : "", onclick: () => go(txHash({ ...f, from, to, offset: "" })) }, label)),
    h("button", { type: "button", class: "link", onclick: () => go("#transactions") }, "Clear all filters"));

  const summary = h("div", { class: "tx-summary" });
  const results = h("div");
  view.replaceChildren(card(cardHead("Transactions", "Every transaction, with a split shown as its separate parts. Click a payee or category in the list to filter by it."), form, quickRow), card(summary, results));

  async function loadResults() {
    const data = await api("/api/transactions", { ...f, limit: 50 });
    summary.replaceChildren(
      h("div", { "data-hint": "tx_count", tabindex: "0" }, h("span", { class: "label" }, "Transactions"), h("strong", {}, data.count.toLocaleString())),
      ...[["Money in", data.money_in, "pos", "tx_in"], ["Money out", data.money_out, "", "tx_out"], ["Net", data.net, data.net < 0 ? "neg" : "", "tx_net"]].map(([label, n, cls, hint]) => {
        const work = workLabel(n);
        return h("div", { "data-hint": hint, tabindex: "0" }, h("span", { class: "label" }, label), h("strong", { class: cls }, fmt(n)), work ? h("span", { class: "sub work" }, work) : null);
      }));

    if (data.groups) {
      const max = Math.max(...data.groups.map((g) => Math.abs(g.total)), 1);
      const table = h("table");
      fillTable(table, [[labelForGroup(f.group_by)], ["Count", "num"], ["Money out", "num"], ["Money in", "num"], ["Net", "num"], [""]],
        data.groups.map((g) => clickRow([
          h("td", { class: "wrap", "data-sort": f.group_by === "month" ? g.key : g.label }, f.group_by === "month" ? monthLabel(g.key + "-01", { month: "long", year: "numeric" }) : g.label),
          h("td", { class: "num", "data-sort": g.count }, g.count.toLocaleString()),
          h("td", { class: "num", "data-sort": g.money_out }, fmt(g.money_out)), h("td", { class: "num", "data-sort": g.money_in }, fmt(g.money_in)), amountCell(g.total),
          h("td", { class: "share" }, Object.assign(h("span", { class: `share-bar ${g.total < 0 ? "out" : "in"}` }), { style: `width:${(Math.abs(g.total) / max) * 100}%` }))],
          () => drill(g), "Show these transactions")),
        "No transactions match these filters.", `tx-groups-${f.group_by}`);
      results.replaceChildren(h("div", { class: "table-wrap" }, table));
      return;
    }

    const table = h("table");
    fillTable(table, [["In charts", "check", "tx_in_charts"], ["Date"], ["Payee"], ["Category"], ["Account"], ["Memo"], ["Amount", "num"]],
      data.rows.map((r) => h("tr", { class: r.excluded ? "excluded-row" : null },
        h("td", { class: "check" }, Object.assign(h("input", {
          type: "checkbox", "aria-label": `Include ${r.payee || "this transaction"} on ${dayLabelYear(r.date)} in charts`,
          title: r.excluded ? "Left out of charts. Check to include it again." : "Uncheck to leave this transaction out of charts and averages",
        }), { checked: !r.excluded, onchange: async (e) => { await setExcluded([r.transaction_id], !e.target.checked); loadResults(); } })),
        h("td", { "data-sort": r.date }, dayLabelYear(r.date)),
        h("td", { class: "wrap" }, r.payee_id ? h("button", { type: "button", class: "link", onclick: () => update({ payee_id: r.payee_id }) }, r.payee || "—") : (r.payee || "—"),
          r.tag ? h("button", { type: "button", class: "tag", title: `Every transaction tagged ${r.tag}`, onclick: () => update({ tag: r.flag_color }) },
            h("i", { class: `swatch ${tagClass(r.flag_color, meta.tags)}` }), r.tag) : null,
          r.split ? h("span", { class: "tag" }, "split") : null, r.approved ? null : h("span", { class: "tag" }, "unapproved")),
        h("td", { class: "wrap" }, r.category_id && r.kind === "spending" ? h("button", { type: "button", class: "link", onclick: () => update({ category_id: r.category_id }) }, r.category) : r.category),
        h("td", { class: "wrap" }, r.account || "—"),
        h("td", { class: "wrap memo" }, r.memo || ""),
        amountCell(r.amount))),
      "No transactions match these filters.");
    // The list is paged, so header clicks re-sort the whole result on the server, not just this page.
    makeSortable(table, "tx-list", {
      only: Object.keys(HEADER_SORTS),
      current: currentHeaderSort(f.sort),
      onSort: (label, dir) => {
        const sort = HEADER_SORTS[label][dir];
        const dropdown = view.querySelector('select[aria-label="Sort"]');
        if (dropdown) dropdown.value = sort;  // keep the Sort dropdown in step with the header
        update({ sort });
      },
    });
    const offset = data.offset, end = offset + data.rows.length;
    const pager = h("div", { class: "pager" },
      h("button", { type: "button", disabled: offset === 0 ? "" : null, onclick: () => update({ offset: String(Math.max(0, offset - data.limit)) }, { resetOffset: false }) }, "Newer"),
      h("span", { class: "muted small" }, data.count ? `${offset + 1}–${end} of ${data.count.toLocaleString()}` : ""),
      h("button", { type: "button", disabled: end >= data.count ? "" : null, onclick: () => update({ offset: String(offset + data.limit) }, { resetOffset: false }) }, "Older"));
    if (f.sort && f.sort !== "date_desc") pager.firstChild.textContent = "Previous", pager.lastChild.textContent = "Next";
    results.replaceChildren(h("div", { class: "table-wrap" }, table), pager);
  }

  function drill(g) {
    const next = { ...f, group_by: "", offset: "" };
    if (f.group_by === "payee") next.payee_id = g.key;
    else if (f.group_by === "category") {
      if (KIND_LABELS[g.key]) next.kind = g.key; else next.category_id = g.key;
    } else if (f.group_by === "account") next.account_id = g.key;
    else if (f.group_by === "tag") next.tag = g.key || "none";
    else if (f.group_by === "month") Object.assign(next, monthBounds(g.key + "-01"));
    go(txHash(next));
  }

  await loadResults();
}

function labelForGroup(by) {
  return { payee: "Payee", category: "Category", month: "Month", account: "Account", tag: "Tag" }[by] || "Group";
}
