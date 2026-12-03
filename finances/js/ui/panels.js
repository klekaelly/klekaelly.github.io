// Slide-out side panels (alerts, settings) sharing one backdrop.

import { $ } from "../core/dom.js";

const PANELS = { "alerts-drawer": "alerts-btn", "settings-drawer": "settings-btn" };
export let openPanelId = null;
let panelReturnFocus = null;
export function openPanel(id) {
  if (openPanelId && openPanelId !== id) closePanel();
  if (openPanelId !== id) panelReturnFocus = document.activeElement;
  openPanelId = id;
  const panel = $(id);
  panel.inert = false;
  panel.classList.add("open");
  $("drawer-backdrop").classList.add("open");
  $(PANELS[id]).setAttribute("aria-expanded", "true");
}
export function closePanel() {
  if (!openPanelId) return;
  const panel = $(openPanelId);
  panel.classList.remove("open");
  panel.inert = true;
  $(PANELS[openPanelId]).setAttribute("aria-expanded", "false");
  $("drawer-backdrop").classList.remove("open");
  openPanelId = null;
  if (panelReturnFocus && panelReturnFocus.focus) panelReturnFocus.focus();
}
export function initPanels() {
  $("drawer-backdrop").addEventListener("click", closePanel);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closePanel(); });
}
