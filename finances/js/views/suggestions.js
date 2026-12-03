// Overview: the Suggestions card. Shows the top ideas; each Refresh regenerates
// them and moves on to the next few, wrapping around.

import { api } from "../core/api.js";
import { $, h } from "../core/dom.js";
import { moneyText } from "../core/format.js";
import { state } from "../core/state.js";
import { markUpdated, whileBusy } from "../ui/components.js";

const PER_PAGE = 4;

export function renderSuggestions(items) {
  if (state.suggestionsOffset >= items.length) state.suggestionsOffset = 0;
  const start = state.suggestionsOffset, shown = items.slice(start, start + PER_PAGE);
  $("suggestions").replaceChildren(...(shown.length ? shown.map((s) =>
    h("li", {}, h("a", { href: s.link || "#overview", class: "suggestion" },
      h("span", { class: "topic" }, s.topic.charAt(0).toUpperCase() + s.topic.slice(1)),
      h("span", {}, h("strong", {}, moneyText(s.title)), h("span", { class: "suggestion-text" }, moneyText(s.text)))))
  ) : [h("li", { class: "empty-note" }, "Nothing to suggest right now.")]));
  $("suggestions-pager").textContent = items.length > PER_PAGE
    ? `${start + 1} to ${start + shown.length} of ${items.length}. Refresh shows the next ones.`
    : "";
  markUpdated("suggestions-updated");
}

export function initSuggestions() {
  const button = $("suggestions-refresh");
  button.addEventListener("click", () => whileBusy(button, async () => {
    const { suggestions } = await api("/api/suggestions");
    state.suggestionsOffset = suggestions.length > PER_PAGE ? state.suggestionsOffset + PER_PAGE : 0;
    renderSuggestions(suggestions);
  }));
}
