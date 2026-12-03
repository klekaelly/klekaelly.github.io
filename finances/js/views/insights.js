// Overview: the Insights card (what stands out in your data), with Refresh.

import { api } from "../core/api.js";
import { $, h } from "../core/dom.js";
import { moneyText } from "../core/format.js";
import { markUpdated, whileBusy } from "../ui/components.js";

// The mark beside each insight is a colored shape drawn in CSS; this is its name for screen readers.
const TONES = { good: "Good news", warn: "Heads up", info: "For your information" };

export function renderInsights(items) {
  $("insights").replaceChildren(...(items.length ? items.map((i) => {
    const label = TONES[i.tone] || TONES.info;
    return h("li", {}, h("a", { href: i.link, class: `insight ${i.tone}` },
      h("span", { class: "insight-icon", role: "img", "aria-label": label, title: label }),
      h("span", {}, h("strong", {}, moneyText(i.title)), h("span", { class: "insight-text" }, moneyText(i.text)))));
  }) : [h("li", { class: "empty-note" }, "Nothing stands out right now.")]));
  markUpdated("insights-updated");
}

export function initInsights() {
  const button = $("insights-refresh");
  button.addEventListener("click", () => whileBusy(button, async () => renderInsights((await api("/api/insights")).insights)));
}
