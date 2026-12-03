// Sync status in the header, the Sync button, and auto-sync when data is stale.

import { $ } from "../core/dom.js";
import { timeAgo } from "../core/format.js";
import { route } from "../core/router.js";
import { state } from "../core/state.js";
import { showMessage } from "../ui/components.js";
import { renderExclusionNote } from "./exclusions.js";

const AUTO_SYNC_AFTER_MINUTES = 60;

export function renderStatus(status) {
  state.status = status;
  renderExclusionNote(status.exclusions);
  const paused = status.cooldown_seconds_left > 0 ? Math.ceil(status.cooldown_seconds_left / 60) : 0;
  $("sync-info").textContent = (status.last_sync_at ? `Updated ${timeAgo(status.last_sync_at)}` : "Not synced yet")
    + (status.last_sync_error ? ". The last attempt failed." : "") + (paused ? ` Syncing is paused for ${paused} min.` : "");
  // The request count lives in the Settings panel (and the Sync button's tooltip), not the page header.
  const usage = `YNAB requests in the last hour: ${status.requests_last_hour}. This app stops itself at ${status.local_hourly_cap}; YNAB allows ${status.ynab_hourly_limit}.`;
  $("api-usage").textContent = usage;
  $("sync-btn").title = usage;
}

export async function runSync() {
  const btn = $("sync-btn");
  btn.disabled = true;
  btn.textContent = "Syncing…";
  try {
    const res = await fetch("/api/sync", { method: "POST", headers: { "X-Requested-With": "finances-dashboard" } });
    const body = await res.json();
    showMessage(body.ok ? "" : body.message, !body.ok && !body.skipped);
    state.meta = null;
    await route();
  } catch (err) {
    showMessage(`Sync failed: ${err.message}`, true);
  } finally {
    btn.disabled = false;
    btn.textContent = "Sync with YNAB";
  }
}

export function maybeAutoSync() {
  if (state.autoSyncTried || !state.status) return;
  state.autoSyncTried = true;
  const s = state.status;
  const stale = !s.last_sync_at || Date.now() / 1000 - s.last_sync_at > AUTO_SYNC_AFTER_MINUTES * 60;
  if (stale && s.cooldown_seconds_left === 0) runSync();
}
