// Recovery: HRV against your baseline, resting heart rate, sleep, Body Battery and stress, aligned by day.

import { api } from "../core/api.js";
import { h } from "../core/dom.js";
import { day, round, shortDay } from "../core/format.js";
import { columns, lines } from "../ui/charts.js";
import { card, cardHead, chartBox, legend, segmented, tile } from "../ui/components.js";

let range = 90;
const STATUS = { BALANCED: "Balanced", UNBALANCED: "Unbalanced", LOW: "Low", POOR: "Poor", NONE: "No status yet" };

export async function recovery(view) {
  const d = await api("/api/recovery", { days: range });
  const days = d.days, labels = days.map((r) => shortDay(r.date)), s = d.summary;
  const hosts = { hrv: chartBox(), rhr: chartBox(), sleep: chartBox(), bb: chartBox(), stress: chartBox() };
  const pick = (key) => days.map((r) => r[key]);
  const tipFor = (rows) => (i) => [day(days[i].date), rows(days[i])];
  const compare = (key, unit, digits = 0) => (s[key].week == null ? "—" : `${round(s[key].week, digits)} ${unit}`);
  const usual = (key, unit, digits = 0) => (s[key].baseline == null ? "" : `usual ${round(s[key].baseline, digits)} ${unit}`);
  const last = d.last_hrv;
  view.replaceChildren(
    h("div", { class: "head-controls" }, segmented([[30, "30 days"], [90, "90 days"], [180, "6 months"], [365, "1 year"]], range,
      (v) => { range = v; recovery(view); }, "Range")),
    h("div", { class: "tiles" },
      tile("HRV status", last ? STATUS[last.hrv_status] || last.hrv_status || "—" : "—", { sub: last ? `Last night ${last.hrv} ms (${shortDay(last.date)})` : "No HRV data yet" }),
      tile("HRV, 7-day avg", compare("hrv", "ms"), { sub: usual("hrv", "ms") }),
      tile("Resting HR", compare("resting_hr", "bpm"), { sub: usual("resting_hr", "bpm") }),
      tile("Sleep", compare("sleep_hours", "h", 1), { sub: usual("sleep_hours", "h", 1) }),
      tile("Sleep score", compare("sleep_score", ""), { sub: usual("sleep_score", "") }),
      tile("Stress", compare("stress", ""), { sub: usual("stress", "") })),
    card(cardHead("Overnight HRV", "The shaded range is your personal balanced range from Garmin."),
      legend([["line-swatch s1", "Last night"], ["line-swatch muted-line", "7-day average"], ["band-swatch", "Balanced range"]]), hosts.hrv),
    h("div", { class: "grid-2" },
      card(cardHead("Resting heart rate", "Lower than usual generally means well recovered."), hosts.rhr),
      card(cardHead("Sleep", "Hours asleep each night"), hosts.sleep),
      card(cardHead("Body Battery", "Daily high and low"), legend([["line-swatch s1", "High"], ["line-swatch s2", "Low"]]), hosts.bb),
      card(cardHead("Stress", "Average stress level (0–100)"), hosts.stress)),
  );
  lines(hosts.hrv, {
    label: "Overnight HRV", labels, includeZero: false, band: { lo: pick("hrv_low"), hi: pick("hrv_high") },
    series: [{ cls: "s1", values: pick("hrv") }, { cls: "muted-line", values: pick("hrv_weekly") }],
    tooltip: tipFor((r) => [["s1", "Last night", r.hrv == null ? "—" : `${r.hrv} ms`], [null, "7-day average", r.hrv_weekly == null ? "—" : `${r.hrv_weekly} ms`],
      [null, "Balanced range", r.hrv_low == null ? "—" : `${r.hrv_low}–${r.hrv_high} ms`], [null, "Status", STATUS[r.hrv_status] || r.hrv_status || "—"]]),
  });
  lines(hosts.rhr, { label: "Resting heart rate", labels, includeZero: false, series: [{ cls: "s1", values: pick("resting_hr") }],
    tooltip: tipFor((r) => [["s1", "Resting HR", r.resting_hr == null ? "—" : `${r.resting_hr} bpm`]]) });
  columns(hosts.sleep, { label: "Hours of sleep", labels, series: [{ cls: "s1", values: pick("sleep_hours") }],
    tooltip: tipFor((r) => [["s1", "Asleep", r.sleep_hours == null ? "—" : `${round(r.sleep_hours, 1)} h`], [null, "Sleep score", round(r.sleep_score)]]) });
  lines(hosts.bb, { label: "Body Battery", labels, series: [{ cls: "s1", values: pick("body_battery_high") }, { cls: "s2", values: pick("body_battery_low") }],
    tooltip: tipFor((r) => [["s1", "High", round(r.body_battery_high)], ["s2", "Low", round(r.body_battery_low)]]) });
  lines(hosts.stress, { label: "Stress", labels, series: [{ cls: "s1", values: pick("stress") }],
    tooltip: tipFor((r) => [["s1", "Average stress", round(r.stress)]]) });
}
