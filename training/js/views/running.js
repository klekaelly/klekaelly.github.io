// Running: weekly distance, best efforts (from Garmin's fastest splits), pace vs heart rate, zones, recent runs.

import { api } from "../core/api.js";
import { h } from "../core/dom.js";
import { clock, day, distUnit, monthYear, pace, paceValue, round } from "../core/format.js";
import { hbars, scatter } from "../ui/charts.js";
import { card, cardHead, cell, chartBox, legend, linkRow, segmented, table } from "../ui/components.js";
import { activityTable, conditionsCard, hillsCard, weeklyDistance } from "./shared.js";

let chosen = "5000";

export function zoneRows(hoursPerZone, prefix = "Zone") {
  const total = hoursPerZone.reduce((a, b) => a + b, 0) || 1;
  return hoursPerZone.map((v, i) => ({ label: `${prefix} ${i + 1}`, value: v, cls: `z${i + 1}`,
    text: `${round(v, 1)} h, ${Math.round((v / total) * 100)}%` }));
}

export async function running(view) {
  const d = await api("/api/running");
  const weeksHost = chartBox(), historyHost = chartBox(), paceHost = chartBox(), zonesHost = chartBox();
  if (!d.best.some((b) => b.key === chosen) && d.best.length) chosen = d.best[0].key;
  const historyCard = card();
  const drawHistory = () => {
    const b = d.best.find((x) => x.key === chosen);
    historyCard.replaceChildren(
      cardHead(`Best ${b ? b.label : ""} over time`, "Your fastest stretch of this distance within each run (higher on the chart = faster)",
        segmented(d.best.map((x) => [x.key, x.label]), chosen, (k) => { chosen = k; drawHistory(); }, "Distance")),
      historyHost);
    if (!b) return;
    scatter(historyHost, {
      label: `Best ${b.label} times`, reversed: true,
      points: b.history.map((p) => ({ ...p, x: Date.parse(p.date), y: p.seconds, cls: p.id === b.all_time.id ? "c4" : "c1" })),
      yFormat: clock, timeAxis: true, xFormat: (v) => monthYear(new Date(v).toISOString()),
      tooltip: (p) => [p.name || "Run", [[null, "Date", day(p.date)], [null, "Time", clock(p.seconds)]]],
      onClick: (p) => { location.hash = `#activity/${p.id}`; },
    });
  };
  const cutoff = Date.now() - 90 * 864e5;
  const [conditions, drawConditions] = conditionsCard(d.conditions) || [null, () => {}];
  const [paceByGrade, drawPaceByGrade] = hillsCard(d.hills) || [null, () => {}];
  view.replaceChildren(...[
    card(cardHead(`Weekly distance (${distUnit()})`, "Last 26 weeks"), weeksHost),
    conditions,
    paceByGrade,
    card(cardHead("Best efforts", "From Garmin's fastest splits. Click a row to open that run."),
      table([["Distance"], ["All-time best", "num"], ["Pace", "num"], ["When"], ["Best in the last year", "num"], ["When"]],
        d.best.map((b) => linkRow([
          h("td", {}, b.label),
          cell(clock(b.all_time.seconds), b.all_time.seconds),
          cell(pace(Number(b.key) / b.all_time.seconds), b.all_time.seconds / Number(b.key)),
          cell(day(b.all_time.date), b.all_time.date, ""),
          cell(b.last_year ? clock(b.last_year.seconds) : "—", b.last_year && b.last_year.seconds),
          cell(b.last_year ? day(b.last_year.date) : "—", b.last_year && b.last_year.date, ""),
        ], `#activity/${b.all_time.id}`)), "No best efforts yet.")),
    historyCard,
    h("div", { class: "grid-2" },
      card(cardHead("Pace vs heart rate", "Runs of 20+ minutes in the last year, grade-adjusted pace. Faster at the same heart rate = fitter."),
        legend([["c1", "Last 90 days"], ["c8", "Earlier"]]), paceHost),
      card(cardHead("Time in heart-rate zones", `Running, last ${d.zones.days} days`), zonesHost)),
    card(cardHead("Recent runs", null, h("a", { href: "#activities/sport=running" }, "All runs")), activityTable(d.recent, "runs")),
  ].filter(Boolean));
  drawConditions();
  drawPaceByGrade();
  weeklyDistance(weeksHost, d.weeks, "c1");
  drawHistory();
  scatter(paceHost, {
    label: "Pace vs heart rate", reversed: true, empty: "Not enough runs with heart rate yet.",
    points: d.pace_hr.map((p) => ({ ...p, x: p.hr, y: paceValue(p.speed), cls: Date.parse(p.date) >= cutoff ? "c1" : "c8" })),
    xFormat: (v) => `${Math.round(v)} bpm`, yFormat: clock, timeAxis: true,
    tooltip: (p) => [day(p.date), [[null, "Avg heart rate", `${Math.round(p.hr)} bpm`], [null, "Grade-adjusted pace", pace(p.speed)]]],
    onClick: (p) => { location.hash = `#activity/${p.id}`; },
  });
  hbars(zonesHost, zoneRows(d.zones.hr), { label: "Hours in each heart-rate zone" });
}
