// Entry point: wires up the header and panels, registers the tabs, and starts the router.

import { api, ensureMeta } from "./core/api.js";
import { $ } from "./core/dom.js";
import { setupCurrency } from "./core/format.js";
import { route, startRouter } from "./core/router.js";
import { state } from "./core/state.js";
import { initAlerts, loadAlerts } from "./features/alerts.js";
import { initSettings, updateModeUI } from "./features/settings.js";
import { maybeAutoSync, renderStatus, runSync } from "./features/sync.js";
import { initHints } from "./ui/hints.js";
import { initPanels } from "./ui/panels.js";
import { renderCategory } from "./views/category.js";
import { renderGuide } from "./views/guide.js";
import { initInsights } from "./views/insights.js";
import { initOverview, renderOverview } from "./views/overview.js";
import { renderPlanner } from "./views/planner.js";
import { initSuggestions } from "./views/suggestions.js";
import { renderTransactions } from "./views/transactions.js";
import { renderTrends } from "./views/trends.js";

// Runs before every tab render: header status, settings and alerts. Returns whether there's data yet.
async function prepare() {
  if (!state.status) {
    const [first, saved] = await Promise.all([api("/api/dashboard", { months: state.overviewMonths }), api("/api/settings")]);
    state.settings = saved;
    updateModeUI();
    setupCurrency(first.overview.currency_format);
    renderStatus(first.status);
    if (first.overview.plan_name) $("plan-name").textContent = first.overview.plan_name;
  } else {
    renderStatus(await api("/api/status"));
  }
  loadAlerts();  // even with no data yet: a failing first sync is exactly when alerts matter
  return state.status.has_data;
}

initPanels();
initHints();
initAlerts();
initSettings();
initOverview();
initInsights();
initSuggestions();
$("sync-btn").addEventListener("click", runSync);

let resizeTimer, lastWidth = innerWidth;
window.addEventListener("resize", () => {
  if (Math.abs(innerWidth - lastWidth) < 40) return;  // ignore mobile toolbar jitter
  lastWidth = innerWidth;
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(route, 250);
});
try { matchMedia("(prefers-color-scheme: dark)").addEventListener("change", route); } catch (_) { /* old browsers */ }

startRouter({
  views: {
    overview: renderOverview,
    trends: renderTrends,
    category: renderCategory,
    planner: renderPlanner,
    transactions: renderTransactions,
    guide: renderGuide,
  },
  needsData: new Set(["overview", "trends", "category", "planner", "transactions"]),
  prepare,
  beforeDataView: ensureMeta,
  afterRender: maybeAutoSync,
});
