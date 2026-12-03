// Formatting in your Garmin profile's units: miles/feet/°F for "statute_us", km/m/°C otherwise.

let imperial = false;
export function setUnits(system) { imperial = system === "statute_us"; }
export const isImperial = () => imperial;

const MILE = 1609.344, FOOT = 0.3048;
const num = (n, digits = 1) => n == null ? "—" : n.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits });

export const distUnit = () => (imperial ? "mi" : "km");
export const distValue = (m) => (m == null ? null : m / (imperial ? MILE : 1000));
export const dist = (m, digits = 1) => (m == null ? "—" : `${num(distValue(m), digits)} ${distUnit()}`);
export const elevValue = (m) => (m == null ? null : imperial ? m / FOOT : m);
export const elev = (m) => (m == null ? "—" : `${Math.round(elevValue(m)).toLocaleString()} ${imperial ? "ft" : "m"}`);
export const temp = (c) => (c == null ? "—" : imperial ? `${Math.round(c * 9 / 5 + 32)} °F` : `${Math.round(c)} °C`);
export const speedValue = (ms) => (ms == null ? null : ms * (imperial ? 3600 / MILE : 3.6));
export const speed = (ms) => (ms == null ? "—" : `${num(speedValue(ms))} ${imperial ? "mph" : "km/h"}`);

// Seconds as 1:02:03 or 12:34.
export function clock(seconds) {
  if (seconds == null || !isFinite(seconds)) return "—";
  const s = Math.round(seconds), hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60;
  return hh ? `${hh}:${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}` : `${mm}:${String(ss).padStart(2, "0")}`;
}
// Hours as "5 h 20 min" or "45 min".
export function hours(seconds) {
  if (seconds == null) return "—";
  const m = Math.round(seconds / 60);
  return m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min` : `${m} min`;
}
// Seconds per mile (or km) from meters per second.
export const paceValue = (ms) => (ms > 0.3 ? (imperial ? MILE : 1000) / ms : null);
export const pace = (ms) => { const v = paceValue(ms); return v == null ? "—" : `${clock(v)} /${distUnit()}`; };

// "2026-10-29 13:05:00" -> "1:05 pm"
export function timeOfDay(local) {
  const [h, m] = local.slice(11, 16).split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
}
// How a speed effect (natural-log change, as the conditions model reports it) shows up in pace at speed `ms`:
// seconds per mile (or km), positive = slower. effect -0.01 at 10:00/mi -> "+6 s/mi".
export function paceSeconds(ms, effect) {
  const unit = imperial ? MILE : 1000;
  return unit / (ms * Math.exp(effect)) - unit / ms;
}
export const secs = (s) => `${s > 0.5 ? "+" : s < -0.5 ? "−" : "±"}${Math.round(Math.abs(s))} s/${distUnit()}`;
export const tempValue = (c) => (c == null ? null : imperial ? c * 9 / 5 + 32 : c);
export const tempStep = () => (imperial ? 5 / 1.8 : 3);          // 5 °F or 3 °C, in °C
export const tempStepLabel = () => (imperial ? "5 °F" : "3 °C");
export const round = (n, digits = 0) => (n == null ? "—" : num(n, digits));
export const day = (iso) => (iso ? new Date(iso.slice(0, 10) + "T12:00:00").toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "—");
export const shortDay = (iso) => new Date(iso.slice(0, 10) + "T12:00:00").toLocaleDateString(undefined, { month: "short", day: "numeric" });
export const monthYear = (iso) => new Date(iso.slice(0, 10) + "T12:00:00").toLocaleDateString(undefined, { month: "short", year: "2-digit" });
export const typeName = (key) => (key || "other").replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
export const windowName = (s) => (s < 60 ? `${s} s` : s < 3600 ? `${s / 60} min` : `${s / 3600} h`);
