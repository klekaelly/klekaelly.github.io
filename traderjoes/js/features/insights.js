// The Insights panel at the top of Browse. Every load (and every "Show me something new") picks a new set,
// and the desktop's AI model writes each card fresh, in parallel: the panel shows the findings themselves at
// once and swaps the write-ups in as they arrive (see src/insights.py). The same panel as the training
// dashboard's Insights, about the product catalog instead.

import { api, post } from "../core/api.js";
import { h } from "../core/dom.js";
import { calc } from "../ui/components.js";

const SOURCE = { ai: "AI", statistic: "Stat", writing: "Writing…" };
const POLL_MS = 700;
let current;   // the batch this panel is waiting for (a newer one replaces it)

function ago(seconds) {
  const m = Math.round((Date.now() / 1000 - seconds) / 60);
  if (m < 2) return "just now";
  if (m < 60) return `${m} minutes ago`;
  const hrs = Math.round(m / 60);
  return hrs < 48 ? `${hrs} hours ago` : `${Math.round(hrs / 24)} days ago`;
}

function tagTitle(item) {
  if (item.source === "writing") return "The AI model is writing this card now; meanwhile it shows the finding itself";
  if (item.source !== "ai") return "The computed statistic itself";
  const when = item.earlier ? `, ${ago(item.written)} (the desktop's model is off, so this is the last one saved)` : "";
  return `Written by ${item.model}${when} from the exact numbers; every number is checked against them`;
}

function card(item) {
  const behind = item.source === "ai" ? h("details", { class: "insight-source" }, h("summary", {}, "The numbers behind this"),
    h("p", {}, item.statement),
    ...(item.related || []).map((r) => h("p", {}, h("span", { class: "related-topic" }, `Also drawn on (${r.topic}): `), r.statement))) : null;
  return h("article", { class: `insight-card topic-${item.topic.toLowerCase().replace(/[^a-z]+/g, "-")}${item.source === "writing" ? " is-writing" : ""}` },
    h("div", { class: "insight-meta" },
      h("span", { class: "insight-topic" }, item.topic),
      h("span", { class: "insight-source-tag", title: tagTitle(item) }, SOURCE[item.source])),
    item.title ? h("h3", {}, item.title) : null,
    h("p", { class: "insight-text" }, item.text),
    behind,
    h("a", { class: "insight-link", href: item.link }, "See the data →"));
}

function statusLine(data) {
  const s = data.status, n = data.items.length;
  const source = `${s.findings} statistical findings about the catalog`;
  if (s.writing) return `Writing ${n} fresh insights with ${s.model} on your desktop…`;
  if (s.fresh) {
    const failed = data.items.filter((i) => !(i.source === "ai" && !i.earlier)).length;
    return `Written just now by ${s.model} on your desktop (${s.seconds} s) · from ${source}` +
      (failed ? ` · ${failed} didn't pass the number check and show${failed === 1 ? "s" : ""} the last saved write-up or the finding itself` : "");
  }
  if (s.desktop) return `Showing the last saved write-ups (or the findings themselves) · fresh writing is paused (INSIGHTS_WRITER=off)`;
  return `Highlights written by AI from ${source}`;
}

function render(panel, data) {
  panel.querySelector(".insights-grid").replaceChildren(...data.items.map(card));
  panel.querySelector(".insights-status").textContent = statusLine(data);
  current = data.batch;
  if (data.batch) {
    const id = data.batch;
    setTimeout(async () => {
      if (current !== id) return;   // replaced by a newer set
      try { render(panel, await api(`/api/insights/batch?id=${encodeURIComponent(id)}`)); }
      catch { panel.querySelector(".insights-status").textContent = "Lost track of the cards being written; reload to try again."; }
    }, POLL_MS);
  }
}

export async function insightsPanel() {
  const button = h("button", { type: "button", class: "primary" }, "Show me something new");
  const panel = h("section", { class: "card insights-panel", "aria-live": "polite" },
    h("div", { class: "card-head" },
      h("div", {}, h("h2", {}, "Insights", calc()), h("p", { class: "muted small insights-status" }, "Loading…")),
      h("div", { class: "head-controls" }, button)),
    h("div", { class: "insights-grid" }));
  button.addEventListener("click", async () => {
    button.disabled = true;
    try { render(panel, await post("/api/insights/next")); } finally { button.disabled = false; }
  });
  render(panel, await api("/api/insights"));
  return panel;
}
