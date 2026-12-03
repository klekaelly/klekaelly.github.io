// Transactions left out of charts ("In charts" checkboxes on the Transactions tab), and the
// note shown under the header on every page while any are left out.

import { $, h } from "../core/dom.js";
import { fmt } from "../core/format.js";
import { go, route } from "../core/router.js";
import { state } from "../core/state.js";
import { showMessage } from "../ui/components.js";

async function post(body) {
  const res = await fetch("/api/exclusions", {
    method: "POST",
    headers: { "X-Requested-With": "finances-dashboard", "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error("Couldn't update which transactions are in the charts.");
  const data = await res.json();
  renderExclusionNote(data.exclusions);
  return data;
}

export async function setExcluded(transactionIds, excluded) {
  try { await post({ ids: transactionIds, excluded }); } catch (err) { showMessage(err.message, true); }
}

export function renderExclusionNote(summary) {
  if (state.status) state.status.exclusions = summary;
  const note = $("exclusion-note");
  if (!summary || !summary.count) { note.hidden = true; return; }
  const n = summary.count;
  note.replaceChildren(
    h("span", {}, `${n} transaction${n === 1 ? "" : "s"} left out of charts (${fmt(summary.money_out)} out${summary.money_in ? `, ${fmt(summary.money_in)} in` : ""})`),
    h("button", { type: "button", class: "link", onclick: () => go("#transactions/excluded=excluded") }, "Review"),
    h("button", { type: "button", class: "link", onclick: async () => {
      try { await post({ include_all: true }); await route(); } catch (err) { showMessage(err.message, true); }
    } }, "Include all"));
  note.hidden = false;
}
