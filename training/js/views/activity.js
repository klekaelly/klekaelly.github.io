// One activity: summary, per-second charts and laps from the original FIT file, the route outline, and every Garmin field.

import { api } from "../core/api.js";
import { h } from "../core/dom.js";
import { clock, day, dist, distUnit, elev, elevValue, isImperial, pace, paceValue, round, secs, speed, speedValue, temp, timeOfDay, typeName } from "../core/format.js";
import { lines, route } from "../ui/charts.js";
import { calc, card, cardHead, cell, chartBox, table, tile } from "../ui/components.js";
import { paceOrSpeed } from "./shared.js";

const WINDOW_LABELS = { 5: "5 s", 60: "1 min", 300: "5 min", 1200: "20 min", 3600: "1 h" };

function streamCharts(rec, sport) {
  const s = rec.streams;
  const defs = [
    ["heart_rate", "Heart rate", (v) => `${Math.round(v)} bpm`, (v) => v, false],
    ["power", "Power", (v) => `${Math.round(v)} W`, (v) => v, true],
    sport === "running"
      ? ["speed", `Pace (/${distUnit()})`, (v) => clock(v), (v) => paceValue(v), false, true]
      : ["speed", `Speed (${isImperial() ? "mph" : "km/h"})`, (v) => round(v, 1), (v) => speedValue(v), true],
    ["altitude", `Elevation (${isImperial() ? "ft" : "m"})`, (v) => Math.round(v).toLocaleString(), (v) => elevValue(v), false],
    ["cadence", sport === "running" ? "Cadence (steps/min)" : "Cadence (rpm)", (v) => Math.round(v), (v) => (sport === "running" && v < 120 ? v * 2 : v), true],
    ["temperature", `Temperature (${isImperial() ? "°F" : "°C"})`, (v) => round(v), (v) => (isImperial() ? v * 9 / 5 + 32 : v), false],
  ];
  return defs.filter(([key]) => s[key] && s[key].some((p) => p[1] != null)).map(([key, title, fmt, conv, zero, reversed]) => {
    const host = chartBox("short");
    const pts = s[key], values = pts.map((p) => (p[1] == null ? null : conv(p[1])));
    const shown = reversed ? values.map((v) => (v != null && v < 1800 ? v : null)) : values;  // ignore standing-still "paces"
    return [card(h("h3", {}, title), host), () => lines(host, {
      label: title, labels: pts.map((p) => clock(p[0])), height: 160, includeZero: zero, reversed,
      series: [{ cls: "s1", values: shown }], yFormat: fmt, timeAxis: !!reversed,
      tooltip: (i) => [`${clock(pts[i][0])} elapsed`, [["s1", title.replace(/ \(.*/, ""), shown[i] == null ? "—" : fmt(shown[i])]]],
    })];
  });
}

function fieldsTable(garmin) {
  const rows = Object.entries(garmin).filter(([, v]) => v !== null && v !== "" && !(Array.isArray(v) && !v.length))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => h("tr", {}, h("td", {}, k), h("td", { class: "wrap mono" }, typeof v === "object" ? JSON.stringify(v) : String(v))));
  return h("details", {}, h("summary", {}, `All ${rows.length} fields Garmin provides for this activity`),
    h("div", { class: "table-wrap" }, h("table", {}, h("tbody", {}, rows))));
}

// This run's conditions-adjusted pace (computed; src/conditions.py), next to Garmin's grade-adjusted pace.
function conditionsBlock(c, g) {
  if (!c) return null;
  if (!c.adjusted) {
    return card(cardHead(["Conditions-adjusted pace", calc()]),
      h("p", { class: "muted" }, `Not calculated: only ${Math.round(c.share * 100)}% of the moving time was at running pace. ` +
        "The hill and temperature model learned from running, so it would be guessing for a run that was mostly walking or hiking."));
  }
  const delta = (v) => secs(paceValue(v) - paceValue(c.actual));
  return card(
    cardHead(["Conditions-adjusted pace", calc()],
      `This effort on flat ground at ${temp(c.ref_c)} (watch reading), from your personal hill and temperature model. ` +
      `Based on the running segments: ${Math.round(c.share * 100)}% of moving time (walking and stops left out).`),
    h("div", { class: "tiles" },
      tile("Running pace", pace(c.actual), { calc: true, sub: "running segments only" }),
      tile("Hills", delta(c.hills_removed), { calc: true, sub: "removing them changes pace by" }),
      tile("Temperature", delta(c.heat_removed), { calc: true, sub: c.temp_c == null ? "no temperature recorded" : `watch read ${temp(c.temp_c)}` }),
      tile("Conditions-adjusted", pace(c.adjusted), { calc: true, cls: "hero-calc" }),
      g.avgGradeAdjustedSpeed ? tile("Garmin grade-adjusted", pace(g.avgGradeAdjustedSpeed), { sub: "Garmin's, hills only, whole activity" }) : null));
}

export async function activity(view, id) {
  const d = await api(`/api/activities/${encodeURIComponent(id)}`);
  const a = d.summary, g = d.garmin, rec = d.recording;
  const streams = rec ? streamCharts(rec, a.sport) : [];
  const routeHost = chartBox();
  const fileNote = !d.file ? "The original file hasn't been downloaded yet; it will be on the next sync."
    : d.file.status === "missing" ? "Garmin has no original file for this activity (e.g. a manual entry)."
    : d.file.status === "error" ? "The original file couldn't be downloaded; the next sync tries again."
    : rec && !rec.crc_ok ? "The original file's checksum didn't match; charts may be incomplete." : "";
  const curve = rec && rec.power_curve;
  view.replaceChildren(...[   // optional sections are null; replaceChildren would print them as text
    h("p", {}, h("a", { href: "#activities" }, "All activities")),
    h("div", {}, h("h2", { class: "big" }, a.name || typeName(a.type_key)),
      h("p", { class: "muted" }, `${typeName(a.type_key)}, ${day(a.start_local)} at ${timeOfDay(a.start_local)}`)),
    h("div", { class: "tiles" },
      a.distance ? tile("Distance", dist(a.distance, 2)) : null,
      tile("Time", clock(a.duration), { sub: g.movingDuration ? `moving ${clock(g.movingDuration)}` : "" }),
      a.distance ? tile(a.sport === "running" ? "Pace" : "Speed", paceOrSpeed(a),
        { sub: a.sport === "running" && g.avgGradeAdjustedSpeed ? `grade-adjusted ${pace(g.avgGradeAdjustedSpeed)}` : "" }) : null,
      a.avg_hr ? tile("Heart rate", `${round(a.avg_hr)} bpm`, { sub: a.max_hr ? `max ${round(a.max_hr)}` : "" }) : null,
      a.avg_power ? tile("Power", `${round(a.avg_power)} W`, { sub: a.norm_power ? `normalized ${round(a.norm_power)} W` : "" }) : null,
      a.elevation_gain ? tile("Elevation gain", elev(a.elevation_gain)) : null,
      a.training_load ? tile("Training load", round(a.training_load), { sub: g.trainingEffectLabel ? typeName(g.trainingEffectLabel.toLowerCase()) : "" }) : null,
      a.aerobic_te ? tile("Training effect", `${round(a.aerobic_te, 1)} aerobic`, { sub: a.anaerobic_te != null ? `${round(a.anaerobic_te, 1)} anaerobic` : "" }) : null,
      a.calories ? tile("Calories", round(a.calories)) : null),
    fileNote ? h("p", { class: "message" }, fileNote) : null,
    conditionsBlock(d.conditions, g),
    rec && rec.route.length > 1 ? card(cardHead("Route", "The GPS track's outline (drawn locally; no map service is contacted). Green = start."), routeHost) : null,
    streams.length ? h("div", { class: "grid-2" }, streams.map(([c]) => c)) : null,
    curve ? card(cardHead(["Best power in this activity", calc()]), h("div", { class: "tiles" },
      Object.entries(WINDOW_LABELS).filter(([w]) => curve[w]).map(([w, label]) => tile(label, `${round(curve[w])} W`)))) : null,
    rec && rec.laps.length > 1 ? card(cardHead("Laps"), table(
      [["Lap"], ["Time", "num"], ["Distance", "num"], [a.sport === "running" ? "Pace" : "Speed", "num"], ["Avg HR", "num"], ["Avg power", "num"], ["Cadence", "num"], ["Ascent", "num"]],
      rec.laps.map((l, i) => h("tr", {},
        cell(String(i + 1), i + 1, ""),
        cell(clock(l.total_timer_time), l.total_timer_time),
        cell(dist(l.total_distance, 2), l.total_distance),
        cell(a.sport === "running" ? pace(l.avg_speed) : speed(l.avg_speed), l.avg_speed),
        cell(round(l.avg_heart_rate), l.avg_heart_rate),
        cell(l.avg_power ? `${round(l.avg_power)} W` : "—", l.avg_power),
        cell(round(a.sport === "running" && l.avg_cadence ? l.avg_cadence * 2 : l.avg_cadence), l.avg_cadence),   // runs: FIT stores strides, shown as steps
        cell(l.total_ascent != null ? elev(l.total_ascent) : "—", l.total_ascent))), "", "laps")) : null,
    card(cardHead("Everything else", `Garmin's full record for this activity${d.file && d.file.size ? `, original file ${round(d.file.size / 1024)} KB` : ""}`), fieldsTable(g)),
  ].filter(Boolean));
  if (rec && rec.route.length > 1) route(routeHost, rec.route);
  streams.forEach(([, draw]) => draw());
}
