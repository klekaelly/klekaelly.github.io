// Alerts: the red critical bar on every page and the alerts side panel.

import { api } from "../core/api.js";
import { $, h } from "../core/dom.js";
import { moneyText } from "../core/format.js";
import { state } from "../core/state.js";
import { showMessage } from "../ui/components.js";
import { closePanel, openPanel, openPanelId } from "../ui/panels.js";

const SEVERITY = { critical: "Critical", warn: "Warning", info: "Info" };
export async function loadAlerts() {
  try { renderAlerts(await api("/api/alerts")); } catch (_) { /* checks are best-effort */ }
}

async function setDismissed(ids, dismissed) {
  const res = await fetch("/api/alerts/dismiss", {
    method: "POST",
    headers: { "X-Requested-With": "finances-dashboard", "Content-Type": "application/json" },
    body: JSON.stringify({ ids, dismissed }),
  });
  if (!res.ok) { showMessage("Couldn't update the alert.", true); return; }
  renderAlerts(await res.json());
}

function alertTime(ts) {
  return new Date(ts * 1000).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function renderAlerts(data) {
  state.alerts = data;
  const active = data.active, critical = active.filter((a) => a.severity === "critical");

  const badge = $("alerts-badge");
  badge.textContent = String(active.length);
  badge.hidden = !active.length;
  badge.classList.toggle("critical", critical.length > 0);
  $("alerts-btn").setAttribute("aria-label", `Alerts: ${active.length} active${critical.length ? `, ${critical.length} critical` : ""}`);

  // Only critical alerts take space at the top of the page, one line each; the explanation is a click away.
  const bar = $("critical");
  bar.replaceChildren(...critical.slice(0, 3).map((a) => h("div", { class: "critical-item", role: "alert" },
    h("span", { class: "critical-label" }, "Critical"),
    h("strong", {}, moneyText(a.title)),
    h("button", { type: "button", class: "link", onclick: () => openDrawer("active", a.id) }, "What to do"))),
    ...(critical.length > 3 ? [h("button", { type: "button", class: "link more", onclick: () => openDrawer("active") }, `${critical.length - 3} more critical`)] : []));
  bar.hidden = !critical.length;

  renderDrawer();
}

function renderDrawer(focusId) {
  const data = state.alerts;
  if (!data) return;
  const tabs = [["active", "Active", data.active], ["dismissed", "Dismissed", data.dismissed], ["resolved", "Resolved", data.resolved]];
  $("alerts-tabs").replaceChildren(...tabs.map(([key, label, list]) => h("button", {
    type: "button", role: "tab", "aria-selected": String(state.alertsTab === key),
    onclick: () => { state.alertsTab = key; renderDrawer(); },
  }, `${label} (${list.length})`)));

  const list = tabs.find(([key]) => key === state.alertsTab)[2];
  const body = $("alerts-list");
  const empty = { active: "No active alerts. Every check passed.", dismissed: "Nothing dismissed.", resolved: "Nothing resolved in the last 90 days." }[state.alertsTab];
  const bulk = state.alertsTab === "active" && list.length > 1
    ? h("div", { class: "drawer-bulk" }, h("button", { type: "button", class: "link small", onclick: () => setDismissed(list.map((a) => a.id), true) }, "Dismiss all"))
    : null;
  body.replaceChildren(...(bulk ? [bulk] : []), ...(list.length ? list.map((a) => {
    const severity = SEVERITY[a.severity] || SEVERITY.info;
    const when = a.resolved_at
      ? `First noticed ${alertTime(a.first_seen)}, resolved ${alertTime(a.resolved_at)}`
      : `First noticed ${alertTime(a.first_seen)}, still there ${alertTime(a.last_seen)}` + (a.dismissed_at ? `, dismissed ${alertTime(a.dismissed_at)}` : "");
    const actions = [];
    if (a.link) actions.push(h("a", { href: a.link, onclick: closeDrawer }, "Review"));
    if (!a.resolved_at) actions.push(h("button", { type: "button", class: "link", onclick: () => setDismissed([a.id], !a.dismissed_at) }, a.dismissed_at ? "Restore" : "Dismiss"));
    return h("article", { class: `alert-card ${a.severity}${a.resolved_at ? " resolved" : ""}`, id: `alert-${a.id}`, tabindex: "-1" },
      h("div", { class: "alert-top" },
        h("span", { class: `sev-pill ${a.severity}` }, h("span", { class: "sev-icon", "aria-hidden": "true" }), severity),
        a.resolved_at ? h("span", { class: "tag" }, "resolved") : null),
      h("strong", {}, moneyText(a.title)),
      h("p", { class: "alert-text" }, moneyText(a.text)),
      h("p", { class: "alert-meta" }, when),
      actions.length ? h("div", { class: "alert-actions" }, actions) : null);
  }) : [h("p", { class: "empty-note" }, empty)]));
  if (focusId) {
    const card = document.getElementById(`alert-${focusId}`);
    if (card) { card.scrollIntoView({ block: "nearest" }); card.focus(); }
  }
}

function openDrawer(tab = "active", focusId) {
  state.alertsTab = tab;
  openPanel("alerts-drawer");
  renderDrawer(focusId);
  if (!focusId) $("drawer-close").focus();
}
const closeDrawer = closePanel;
export function initAlerts() {
  $("alerts-btn").addEventListener("click", () => (openPanelId === "alerts-drawer" ? closePanel() : openDrawer()));
  $("drawer-close").addEventListener("click", closePanel);
}
