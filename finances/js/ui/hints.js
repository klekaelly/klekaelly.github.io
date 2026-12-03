// Hover hints: any element with data-hint="<key>" shows a short explanation (from hint-text.js)
// after a brief pause, and hides it when the pointer or keyboard focus moves away.

import { h } from "../core/dom.js";
import { hoursMode, hourValue, money } from "../core/format.js";
import { state } from "../core/state.js";
import { HINTS } from "./hint-text.js";

const SHOW_DELAY_MS = 300;
const bubble = h("div", { class: "hint", role: "tooltip", id: "hint-bubble" });
bubble.hidden = true;
let timer = null, current = null, touchShown = false;   // touchShown: opened by a tap, which has no hover to end it

function textFor(key) {
  const hint = HINTS[key];
  if (!hint) return null;
  let text = hint.text;
  const left = state.status && state.status.exclusions ? state.status.exclusions.count : 0;
  if (left && hint.scope === "charts") text += ` Leaves out the ${left} transaction${left === 1 ? "" : "s"} you've unchecked on the Transactions tab.`;
  if (left && hint.scope === "ynab") text += " Not affected by the transactions you've left out of charts.";
  if (hint.money && hoursMode()) text += ` Shown in hours of work: the dollar amount ÷ ${money.format(hourValue())} an hour.`;
  return text;
}

function show(target) {
  const text = textFor(target.dataset.hint);
  if (!text) return;
  current = target;
  bubble.textContent = text;
  bubble.hidden = false;
  target.setAttribute("aria-describedby", "hint-bubble");
  // Below the element if there's room, otherwise above; kept inside the window.
  const box = target.getBoundingClientRect(), tip = bubble.getBoundingClientRect(), gap = 8;
  const top = box.bottom + gap + tip.height <= innerHeight - 8 ? box.bottom + gap : Math.max(8, box.top - gap - tip.height);
  const left = Math.min(Math.max(8, box.left), innerWidth - tip.width - 8);
  bubble.style.top = `${top}px`;
  bubble.style.left = `${left}px`;
}

function hide() {
  clearTimeout(timer);
  touchShown = false;
  if (current) current.removeAttribute("aria-describedby");
  current = null;
  bubble.hidden = true;
}

function schedule(target) {
  clearTimeout(timer);
  if (target === current) return;
  hide();
  timer = setTimeout(() => show(target), SHOW_DELAY_MS);
}

export function initHints() {
  document.body.append(bubble);
  window.__hintKeys = Object.keys(HINTS);  // lets tests/browser_smoke.py check every data-hint has wording
  document.addEventListener("pointerover", (e) => {
    if (e.pointerType && e.pointerType !== "mouse") return;   // touch: see pointerdown below
    const target = e.target.closest && e.target.closest("[data-hint]");
    if (target) schedule(target);
  });
  document.addEventListener("pointerout", (e) => {
    if (e.pointerType && e.pointerType !== "mouse") return;
    const target = e.target.closest && e.target.closest("[data-hint]");
    if (target && !target.contains(e.relatedTarget)) hide();
  });
  // A touch screen has no hover: tapping something with a hint shows it at once (a second tap on the same
  // thing, or a tap elsewhere, hides it). Anything the tap also does, like sorting a column, still happens.
  document.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse") return;
    const target = e.target.closest && e.target.closest("[data-hint]");
    const again = target && target === current;
    hide();
    if (target && !again) { show(target); touchShown = true; }
  });
  document.addEventListener("focusin", (e) => { const t = e.target.closest("[data-hint]"); if (t) schedule(t); else hide(); });
  document.addEventListener("focusout", () => { if (!touchShown) hide(); });   // a tap moves focus too: keep its hint
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") hide(); });
  addEventListener("scroll", hide, { passive: true });
}

