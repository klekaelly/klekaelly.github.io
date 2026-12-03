// Starts the dashboard: navigation between pages, and the sync button with its progress line.

import { api, post } from "./core/api.js";
import { $ } from "./core/dom.js";
import { setUnits } from "./core/format.js";
import { showMessage } from "./ui/components.js";
import { activities } from "./views/activities.js";
import { activity } from "./views/activity.js";
import { askView } from "./views/ask.js";
import { cycling } from "./views/cycling.js";
import { overview } from "./views/overview.js";
import { racePlan } from "./views/raceplan.js";
import { recovery } from "./views/recovery.js";
import { running } from "./views/running.js";

const VIEWS = { overview, running, cycling, recovery, raceplan: racePlan, activities, activity, ask: askView };
const TAB_OF = { activity: "activities" };
let status = null, routing = Promise.resolve();
let redrawing = false;   // redrawing the same page for a new width (a phone turned sideways), or for new data: stay where you were

async function route() {
  const stay = redrawing ? scrollY : null;
  redrawing = false;
  const raw = location.hash.slice(1) || "overview", slash = raw.indexOf("/");
  let tab = slash === -1 ? raw : raw.slice(0, slash);
  const arg = slash === -1 ? "" : decodeURIComponent(raw.slice(slash + 1));
  if (!VIEWS[tab]) tab = "overview";
  document.querySelectorAll(".tabs a").forEach((a) => a.setAttribute("aria-current", a.dataset.tab === (TAB_OF[tab] || tab) ? "page" : "false"));
  const view = $("view");
  const empty = !status || !status.activities;
  $("empty").hidden = !empty;
  view.hidden = empty;
  if (empty) return;
  showMessage("");
  view.setAttribute("aria-busy", "true");
  try {
    await VIEWS[tab](view, arg);
    if (stay !== null) scrollTo(0, stay);
    else if ((!arg || tab !== "activities") && tab !== "ask") scrollTo(0, 0);
  } catch (err) {
    view.replaceChildren();
    showMessage(err.message, true);
  } finally {
    view.removeAttribute("aria-busy");
    window.__routed = (window.__routed || 0) + 1;   // pages drawn so far: tests/browser_smoke.py waits on this
  }
}
const navigate = () => { routing = routing.then(route, route); return routing; };

// ---- sync status: polled locally (no Garmin requests) every few seconds while a sync runs
const RUNNING = new Set(["profile", "activities", "health", "files", "analyzing", "waiting"]);
const ago = (t) => {
  const m = Math.round((Date.now() / 1000 - t) / 60);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
};
function showStatus(s) {
  const p = s.progress || {}, running = RUNNING.has(p.phase);
  $("sync-btn").disabled = running || !s.has_key;
  $("sync-btn").textContent = running ? "Syncing…" : "Sync now";
  let line = s.last_sync_at ? `Updated ${ago(s.last_sync_at)}` : "Not synced yet";
  if (running) line = p.message || "Syncing…";
  if (running && p.total) line += ` (${Math.round((p.done / p.total) * 100)}%)`;
  if (!running && p.phase === "interrupted") line = "The last sync stopped part-way; Sync now resumes it.";
  if (!running && s.last_sync_error) line = `Last sync failed: ${s.last_sync_error}`;
  if (!s.has_key) line = "Add your Garmin key to .env to sync.";
  $("sync-status").textContent = line;
  $("sync-status").classList.toggle("warn-text", !running && !!s.last_sync_error);
  const files = s.files || {}, got = (files.ok || 0) + (files.missing || 0);
  $("cache-line").textContent = s.activities
    ? `${s.activities.toLocaleString()} activities, ${got.toLocaleString()} original files, ${s.health_days.toLocaleString()} days of health data`
    : "";
  return running;
}
let poll = null, wasRunning = false;
async function refreshStatus() {
  const first = status === null;
  status = await api("/api/status");
  const hadData = !first && $("view").hidden === false;
  const running = showStatus(status);
  if (status.units) setUnits(status.units);
  clearTimeout(poll);
  if (running) poll = setTimeout(refreshStatus, 5000);
  if (first || (!hadData && status.activities) || (wasRunning && !running)) {   // redraw once new data lands
    redrawing = !first;
    navigate();
  }
  wasRunning = running;
}
$("sync-btn").addEventListener("click", async () => {
  $("sync-btn").disabled = true;
  const r = await post("/api/sync");
  showMessage(r.message, !r.ok);
  await refreshStatus();
});

window.addEventListener("hashchange", navigate);
// Charts are drawn to the page's width, so a new width redraws them. Only the width: on a phone the height
// changes all the time while scrolling (the address bar slides away and back), and redrawing then would
// jump to the top of the page.
let resizeTimer, drawnWidth = innerWidth;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (innerWidth === drawnWidth) return;
    drawnWidth = innerWidth;
    redrawing = true;
    navigate();
  }, 300);
});
refreshStatus().catch((err) => showMessage(err.message, true));
