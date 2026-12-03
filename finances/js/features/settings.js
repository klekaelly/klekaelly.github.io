// Settings panel and the $ | Hours toggle.

import * as Charts from "../ui/charts.js";
import { $, debounce, h } from "../core/dom.js";
import { hoursMode, hourValue, money, moneyRound } from "../core/format.js";
import { route } from "../core/router.js";
import { state } from "../core/state.js";
import { segmented, showMessage } from "../ui/components.js";
import { closePanel, openPanel, openPanelId } from "../ui/panels.js";

async function saveSettings(changes) {
  const res = await fetch("/api/settings", {
    method: "POST",
    headers: { "X-Requested-With": "finances-dashboard", "Content-Type": "application/json" },
    body: JSON.stringify(changes),
  });
  if (!res.ok) throw new Error("Those settings weren't valid, so nothing was saved.");
  state.settings = await res.json();
  updateModeUI();
}

async function setDisplay(display) {
  if (display === state.settings.display) return;
  try {
    await saveSettings({ display });
    renderSettings();
    await route();
  } catch (err) { showMessage(err.message, true); }
}

export function updateModeUI() {
  Charts.setUnitFactor(hoursMode() ? hourValue() : 1);
  document.querySelectorAll("#unit-toggle button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.display === state.settings.display)));
  const note = $("mode-note");
  const st = state.settings;
  note.textContent = hoursMode()
    ? `Showing amounts as hours of work at ${money.format(hourValue())}/hour` + (st.take_home_pct < 100 ? ` (${st.take_home_pct}% of ${money.format(st.hourly_rate)})` : "")
    : "";
  note.hidden = !hoursMode();
}

function renderSettings() {
  const st = state.settings;
  const status = h("p", { class: "settings-status small", role: "status" });
  const preview = h("p", { class: "settings-preview" });
  const showPreview = () => {
    const hv = hourValue();
    const week = state.settings.hours_per_week;
    preview.textContent = `1 hour of your time = ${money.format(hv)}. A $100 purchase ≈ ${(100 / hv).toFixed(1)} hours; $1,000 ≈ ${Math.round(1000 / hv)} hours. ` +
      `A work-year (${Math.round(week * 52).toLocaleString()} h) ≈ ${moneyRound.format(week * 52 * hv)}.`;
  };
  const field = (key, label, attrs, help) => {
    const el = h("input", { type: "number", class: "money-input", value: String(st[key]), ...attrs, "aria-describedby": `help-${key}` });
    el.addEventListener("input", debounce(async () => {
      const v = Number(el.value);
      if (el.value === "" || isNaN(v) || v < Number(attrs.min) || v > Number(attrs.max)) {
        status.textContent = `${label} must be between ${attrs.min} and ${attrs.max}.`;
        status.className = "settings-status small neg";
        return;
      }
      try {
        await saveSettings({ [key]: v });
        showPreview();
        status.textContent = "Saved.";
        status.className = "settings-status small pos";
        if (hoursMode()) route();
      } catch (err) {
        status.textContent = err.message;
        status.className = "settings-status small neg";
      }
    }, 400));
    return h("label", { class: "setting" },
      h("span", { class: "setting-label" }, label),
      el,
      h("span", { class: "setting-help", id: `help-${key}` }, help));
  };
  showPreview();
  $("settings-body").replaceChildren(
    h("section", { class: "settings-group" },
      h("h3", {}, "Show amounts as"),
      segmented([["money", "Dollars"], ["hours", "Hours of my work"]], st.display, setDisplay, "Show amounts as"),
      h("p", { class: "setting-help" }, "Hours mode turns every amount on every page into the time it takes you to earn it, a different way to look at the same numbers. The $ / Hours toggle in the header switches instantly.")),
    h("section", { class: "settings-group" },
      h("h3", {}, "Value of an hour"),
      field("hourly_rate", "Hourly pay ($)", { min: "0.01", max: "10000", step: "0.25" }, "Your pay rate per hour."),
      field("take_home_pct", "Take-home share (%)", { min: "1", max: "100", step: "1" },
        "100% uses your full hourly rate. Set it to the share of pay you actually keep after taxes and deductions (for example 80%) to count hours of take-home pay, which is what you really spend."),
      field("hours_per_week", "Hours in a work week", { min: "1", max: "100", step: "1" },
        "Used for the “≈ workdays / work-weeks / work-years” labels on big amounts. 40 = full-time; use your real average if you work part-time or multiple jobs. A workday is a fifth of this; a work-year is 52 weeks."),
      preview,
      status));
}

export function initSettings() {
  $("settings-btn").addEventListener("click", () => {
    if (openPanelId === "settings-drawer") return closePanel();
    renderSettings();
    openPanel("settings-drawer");
    $("settings-close").focus();
  });
  $("settings-close").addEventListener("click", closePanel);
  document.querySelectorAll("#unit-toggle button").forEach((b) => b.addEventListener("click", () => setDisplay(b.dataset.display)));
}
