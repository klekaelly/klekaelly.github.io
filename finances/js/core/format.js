// Formatting: money or hours of work (see Settings), work-time labels, dates.

import * as Charts from "../ui/charts.js";
import { state } from "./state.js";

export let money = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD" });
let moneyCompact = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 });
export let moneyRound = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", maximumFractionDigits: 0 });
export function setupCurrency(format) {
  const code = (format && format.iso_code) || "USD";
  try {
    money = new Intl.NumberFormat(undefined, { style: "currency", currency: code });
    moneyCompact = new Intl.NumberFormat(undefined, { style: "currency", currency: code, notation: "compact", maximumFractionDigits: 1 });
    moneyRound = new Intl.NumberFormat(undefined, { style: "currency", currency: code, maximumFractionDigits: 0 });
  } catch (_) { /* unknown code: keep USD */ }
  Charts.setFormat(fmt, fmtCompact);
}

// Amounts can be shown as dollars or as hours of your work (Settings / header toggle).
export const hoursMode = () => state.settings.display === "hours";
export const hourValue = () => state.settings.hourly_rate * state.settings.take_home_pct / 100;
const hoursCompact = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });
function fmtHours(n, compact = false) {
  const hrs = n / hourValue(), a = Math.abs(hrs), sign = hrs < 0 ? "−" : "";
  if (a < 0.005) return "0 h";
  if (compact && a >= 1000) return `${sign}${hoursCompact.format(a)} h`;
  if (a < 1) return `${sign}${Math.max(1, Math.round(a * 60))} min`;
  if (a < 10) return `${sign}${a.toFixed(1)} h`;
  return `${sign}${Math.round(a).toLocaleString()} h`;
}
// In hours mode, big amounts also get a work-time label ("≈ 2.4 work-years").
// A workday is a fifth of the work week; a work-year is 52 work weeks.
export function workLabel(n) {
  if (!hoursMode() || n == null) return "";
  const hrs = Math.abs(n) / hourValue(), week = state.settings.hours_per_week || 40;
  const units = [[week * 52, "work-year"], [week, "work-week"], [week / 5, "workday"]];
  for (const [size, name] of units) {
    if (hrs >= size) {
      const v = hrs / size, shown = v < 10 ? v.toFixed(1).replace(/\.0$/, "") : Math.round(v).toLocaleString();
      return `≈ ${shown} ${name}${shown === "1" ? "" : "s"}`;
    }
  }
  return "";
}
export function fmt(n) { return n == null ? "—" : hoursMode() ? fmtHours(n) : money.format(n); }
export function fmt0(n) { return n == null ? "—" : hoursMode() ? fmtHours(n) : moneyRound.format(n); }
// Short form for axes and bar labels: whole dollars under 1,000 ("$792"), then "$1.9K".
export function fmtCompact(n) { return hoursMode() ? fmtHours(n, true) : Math.abs(n) < 1000 ? moneyRound.format(n) : moneyCompact.format(n); }
// Inputs (planner, amount filters) are typed in the current unit but stored in dollars.
export const toDisplay = (d) => (hoursMode() ? Math.round((d / hourValue()) * 10) / 10 : Math.round(d * 100) / 100);
export const fromDisplay = (v) => (hoursMode() ? v * hourValue() : v);
// Server-written sentences (insights, alerts) mark amounts as [[money:12.34]] / [[money0:12.34]].
export const moneyText = (text) => String(text || "").replace(/\[\[money(0?):(-?\d+(?:\.\d+)?)\]\]/g, (_, round, v) => (round ? fmt0 : fmt)(Number(v)));
export const pct = (n) => (n == null ? "—" : `${n > 0 ? "+" : ""}${Math.round(n)}%`);
const parseDay = (iso) => new Date(iso.slice(0, 10) + "T00:00:00");
export const monthLabel = (iso, opts = { month: "short" }) => parseDay(iso).toLocaleDateString(undefined, opts);
export const monthLong = (iso) => monthLabel(iso, { month: "long", year: "numeric" });
export const dayLabel = (iso) => parseDay(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
export const dayLabelYear = (iso) => parseDay(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
export function shortMonths(months) {
  const spansYears = months.length > 12;
  return months.map((m, i) => {
    const label = monthLabel(m.month || m);
    return (spansYears && (i === 0 || (m.month || m).slice(5, 7) === "01")) ? `${label} '${(m.month || m).slice(2, 4)}` : label;
  });
}
export function monthBounds(month) {
  const d = parseDay(month);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0);
  const pad = (n) => String(n).padStart(2, "0");
  return { from: month.slice(0, 10), to: `${last.getFullYear()}-${pad(last.getMonth() + 1)}-${pad(last.getDate())}` };
}
export function isoDate(d) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
export function timeAgo(seconds) {
  const mins = Math.round((Date.now() / 1000 - seconds) / 60);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 48) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  return `${Math.round(hours / 24)} days ago`;
}
