// The Insights and Suggestions panels at the top of the Overview. Every load (and every "Show me something
// new") picks a new set, and the desktop's AI model writes each card fresh, in parallel: the panel shows the
// findings themselves at once and swaps the write-ups in as they arrive (see src/insights.py).

import { api, post } from "../core/api.js";
import { h } from "../core/dom.js";
import { calc } from "../ui/components.js";

const DECKS = {
  insights: {
    title: "Insights", noun: "insight", button: "Show me something new",
    sourceLabel: { ai: "AI write-up", statistic: "statistic", writing: "Writing…" },
    plain: "The computed statistic itself",
    behind: "The numbers behind this",
  },
  suggestions: {
    title: "Suggestions", noun: "suggestion", button: "More suggestions",
    sourceLabel: { ai: "AI write-up", statistic: "rule", writing: "Writing…" },
    plain: "Chosen by a rule from your data, shown as the rule states it",
    behind: "The evidence behind this",
  },
};
const POLL_MS = 700;
const current = {};   // deck -> the batch this panel is waiting for (a newer one replaces it)

function ago(seconds) {
  const m = Math.round((Date.now() / 1000 - seconds) / 60);
  if (m < 2) return "just now";
  if (m < 60) return `${m} minutes ago`;
  const hrs = Math.round(m / 60);
  return hrs < 48 ? `${hrs} hours ago` : `${Math.round(hrs / 24)} days ago`;
}

function tagTitle(deck, item) {
  if (item.source === "writing") return "The AI model is writing this card now; meanwhile it shows the finding itself";
  if (item.source !== "ai") return DECKS[deck].plain;
  const when = "";
  return `Written by ${item.model}${when} from the exact numbers; every number is checked against them`;
}

function card(deck, item) {
  const cfg = DECKS[deck];
  const urgent = deck === "suggestions" && item.priority >= 3;
  const behind = item.source === "ai" ? h("details", { class: "insight-source" }, h("summary", {}, cfg.behind),
    h("p", {}, item.statement),
    ...(item.related || []).map((r) => h("p", {}, h("span", { class: "related-topic" }, `Also drawn on (${r.topic}): `), r.statement))) : null;
  return h("article", { class: `insight-card topic-${item.topic.toLowerCase().replace(/\s+/g, "-")}${urgent ? " urgent" : ""}${item.source === "writing" ? " is-writing" : ""}` },
    h("div", { class: "insight-meta" },
      h("span", { class: "insight-topic" }, item.topic),
      item.horizon ? h("span", { class: `horizon horizon-${item.horizon.toLowerCase().replace(/\s+/g, "-")}` }, item.horizon) : null,
      h("span", { class: "insight-source-tag", title: tagTitle(deck, item) }, cfg.sourceLabel[item.source])),
    item.title ? h("h3", {}, item.title) : null,
    h("p", { class: "insight-text" }, item.text),
    behind,
    h("a", { class: "insight-link", href: item.link }, "See the data"));
}

function statusLine(deck, data) {
  const s = data.status, noun = DECKS[deck].noun, n = data.items.length;
  const source = deck === "insights" ? `${s.findings} statistical findings` : `${s.findings} suggestions that apply right now`;
  if (s.writing) return `Writing ${n} fresh ${noun}s with ${s.model} on your desktop…`;
  if (s.fresh) {
    const failed = data.items.filter((i) => !(i.source === "ai" && !i.earlier)).length;
    return `Written just now by ${s.model} on your desktop (${s.seconds} s), from ${source}.` +
      (failed ? ` ${failed} didn't pass the number check, so ${failed === 1 ? "it shows" : "they show"} ${failed === 1 ? "its" : "their"} last saved write-up or the finding itself.` : "");
  }
  return `Written by an AI model from ${source}.`;
}

function render(deck, panel, data) {
  panel.querySelector(".insights-grid").replaceChildren(...data.items.map((item) => card(deck, item)));
  panel.querySelector(".insights-status").textContent = statusLine(deck, data);
  current[deck] = data.batch;
  if (data.batch) {
    const id = data.batch;
    setTimeout(async () => {
      if (current[deck] !== id) return;   // replaced by a newer set
      try { render(deck, panel, await api(`/api/${deck}/batch`, { id })); }
      catch { panel.querySelector(".insights-status").textContent = "Lost track of the cards being written; reload to try again."; }
    }, POLL_MS);
  }
}

export async function deckPanel(deck) {
  const cfg = DECKS[deck];
  const button = h("button", { type: "button", class: "primary" }, cfg.button);
  const panel = h("section", { class: `card insights-panel panel-${deck}`, "aria-live": "polite" },
    h("div", { class: "card-head" },
      h("div", {}, h("h2", {}, cfg.title, calc()), h("p", { class: "muted small insights-status" }, "Loading…")),
      h("div", { class: "head-controls" }, button)),
    h("div", { class: "insights-grid" }));
  button.addEventListener("click", async () => {
    button.disabled = true;
    try { render(deck, panel, await post(`/api/${deck}/next`)); } finally { button.disabled = false; }
  });
  render(deck, panel, await api(`/api/${deck}`));
  return panel;
}
