// Race plan: drop in a course (a GPX file) to see how long it would take you and when you'd reach each aid station,
// from a model learned from your own runs (computed; src/raceplan.py). The file goes only to this computer's server.

import { api, post } from "../core/api.js";
import { debounce, h } from "../core/dom.js";
import { day, dist, distUnit, distValue, elev, elevValue, isImperial, pace, temp, tempValue } from "../core/format.js";
import { lines } from "../ui/charts.js";
import { calc, card, cardHead, chartBox, control, legend, showMessage, tile } from "../ui/components.js";

let data = null;
const showing = () => location.hash.startsWith("#raceplan");     // an answer can land after you've moved to another tab

// 39:13 (hours:minutes of race time) and "2:35 pm · day 2" (time of day from the start time)
const hm = (s) => { const m = Math.round(s / 60); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`; };
function clockAt(start, s) {
  const [hh, mm] = start.split(":").map(Number), total = hh * 60 + mm + Math.round(s / 60);
  const d = Math.floor(total / 1440), t = total % 1440, h24 = Math.floor(t / 60);
  return `${h24 % 12 || 12}:${String(t % 60).padStart(2, "0")} ${h24 < 12 ? "am" : "pm"}${d ? `, day ${d + 1}` : ""}`;
}
const pct = (v) => `${Math.round(Math.abs(v) * 100)}%`;

async function upload(file, view) {
  if (!file) return;
  showMessage(`Reading ${file.name}…`);
  try {
    const res = await fetch("/api/raceplan/course", {
      method: "POST", body: file,
      headers: { "X-Requested-With": "training-dashboard", "Content-Type": "application/gpx+xml" },
    });
    const body = await res.json();
    if (body.error) throw new Error(body.error);
    data = body;
    showMessage("");
    if (showing()) render(view);
  } catch (err) {
    showMessage(err.message, true);
  }
}

const saveSettings = debounce(async (view) => {
  const body = await post("/api/raceplan/settings", data.settings);
  if (body.error) {
    showMessage(body.error, true);
    data = await api("/api/raceplan");             // back to the last settings that were saved
  } else {
    data = body;
  }
  if (showing()) render(view);
}, 500);
function change(view, key, value) {
  data.settings = { ...data.settings, [key]: value };
  saveSettings(view);
}

function dropZone(view) {
  const input = h("input", { type: "file", accept: ".gpx,application/gpx+xml", class: "visually-hidden" });
  input.addEventListener("change", () => upload(input.files[0], view));
  const zone = h("label", { class: "drop-zone" }, input,
    h("strong", {}, data.course ? "Drop another GPX file here, or choose one" : "Drop a race's GPX file here, or choose one"),
    h("span", { class: "muted small" }, "It's read on this computer only. A new file replaces the current course."));
  zone.addEventListener("dragover", (e) => { e.preventDefault(); zone.classList.add("over"); });
  zone.addEventListener("dragleave", () => zone.classList.remove("over"));
  zone.addEventListener("drop", (e) => { e.preventDefault(); zone.classList.remove("over"); upload(e.dataTransfer.files[0], view); });
  return zone;
}

function settingsRow(view) {
  const s = data.effective, m = data.model, custom = data.settings.slowdown_pct != null;
  const startInput = h("input", { type: "time", value: s.start, "aria-label": "Start time" });
  startInput.addEventListener("change", () => startInput.value && change(view, "start", startInput.value));
  const tempInput = h("input", { type: "number", step: "1", value: Math.round(tempValue(s.temp_c)), class: "num-input" });
  tempInput.addEventListener("change", () => {
    const v = Number(tempInput.value);
    if (tempInput.value !== "" && isFinite(v)) change(view, "temp_c", isImperial() ? (v - 32) * 5 / 9 : v);
  });
  const loopsInput = h("input", { type: "number", step: "1", min: "1", max: "20", value: s.loops, class: "num-input" });
  loopsInput.addEventListener("change", () => {
    const v = Number(loopsInput.value);
    if (Number.isInteger(v) && v >= 1 && v <= 20) change(view, "loops", v);
  });
  const slowInput = h("input", { type: "number", step: "0.5", min: "0", max: "20", value: Math.round(s.slowdown_pct * 10) / 10, class: "num-input" });
  slowInput.addEventListener("change", () => {
    const v = Number(slowInput.value);
    if (slowInput.value !== "" && v >= 0 && v <= 20) change(view, "slowdown_pct", v);
  });
  return h("div", { class: "controls" },
    control("Start time", startInput),
    control("Loops of this course", loopsInput),
    control(`Temperature (${isImperial() ? "°F" : "°C"})`, tempInput),
    control(`Slowing after hour ${m.fatigue_from_hours} (% per hour)`, slowInput),
    h("p", { class: "muted small plan-hint" },
      (s.loops > 1 ? `The course is run ${s.loops} times; the start/finish counts as an aid station between loops, and fatigue carries over. ` : "") +
      `Temperature works like a watch reading for the whole day (your reference: ${temp(m.ref_temp_c)}). ` +
      `After hour ${m.fatigue_from_hours}, each hour adds this share of your starting pace; your runs of 6+ hours slowed a median ` +
      `${m.slowdown_pct.toFixed(1)}% per hour`,
      custom ? [" (", h("button", { type: "button", class: "link", onclick: () => change(view, "slowdown_pct", null) }, "use that"), ")."] : "."));
}

function profileChart(host) {
  const c = data.course, p = data.prediction, s = data.effective;
  const pts = c.profile, step = isImperial() ? 1609.344 * 10 : 10000;
  const near = (at) => pts.reduce((best, q, i) => (Math.abs(q[0] - at) < Math.abs(pts[best][0] - at) ? i : best), 0);
  const markers = p.aid.map((a, i) => ({ index: near(a.at_m), label: String(i + 1) }));
  if (p.past_longest_at_m != null) markers.push({ index: near(p.past_longest_at_m), label: `${data.model.longest_hours.toFixed(1)} h`, cls: "limit", bottom: true });
  lines(host, {
    label: `Elevation along ${c.name}, with aid stations`, labels: pts.map((q) => dist(q[0], 0)), height: 220, includeZero: false,
    yFormat: (v) => Math.round(v).toLocaleString(), markers,
    xTick: (i) => i === 0 || Math.floor(pts[i][0] / step) > Math.floor(pts[i - 1][0] / step),
    series: [{ cls: "c8", values: pts.map((q) => elevValue(q[1])) }],
    tooltip: (i) => [dist(pts[i][0]), [[null, "Elevation", elev(pts[i][1])], [null, "Race time", hm(p.profile_elapsed[i])],
      [null, "Time of day", clockAt(s.start, p.profile_elapsed[i])]]],
  });
}

function aidTable(view) {
  const p = data.prediction, s = data.effective, rows = [];
  p.aid.forEach((a, i) => {
    const input = h("input", { type: "number", min: "0", max: "600", step: "1", value: a.stop_min, class: "num-input stop-input",
      "aria-label": `Stop minutes at ${a.name}` });
    input.addEventListener("change", () => {
      const v = Number(input.value);
      if (input.value !== "" && v >= 0 && v <= 600) change(view, "stops", { ...s.stops, [i]: v });
    });
    rows.push(h("tr", { class: a.past_longest ? "beyond" : "" },
      h("td", { class: "num" }, String(i + 1)), h("td", {}, a.name), h("td", { class: "num" }, dist(a.at_m)),
      h("td", { class: "num" }, clockAt(s.start, a.arrive)), h("td", { class: "num" }, hm(a.arrive)),
      h("td", { class: "num muted" }, `${hm(a.strong)}–${hm(a.tough)}`), h("td", { class: "num" }, input)));
  });
  for (const sp of p.splits) {
    rows.push(h("tr", {}, h("td", {}), h("td", {}, "Split"), h("td", { class: "num" }, dist(sp.at_m, 0)),
      h("td", { class: "num" }, clockAt(s.start, sp.arrive)), h("td", { class: "num" }, hm(sp.arrive)), h("td", {}), h("td", {})));
  }
  rows.push(h("tr", { class: "total-row" }, h("td", {}), h("td", {}, "Finish"), h("td", { class: "num" }, dist(data.course.distance_m)),
    h("td", { class: "num" }, clockAt(s.start, p.finish)), h("td", { class: "num" }, hm(p.finish)),
    h("td", { class: "num muted" }, `${hm(p.strong)}–${hm(p.tough)}`), h("td", {})));
  return h("div", { class: "table-wrap" }, h("table", { class: "plan-table" },
    h("thead", {}, h("tr", {}, ["#", "Aid station", "At", "Arrive", "Race time", "Strong–tough", "Stop (min)"].map((t, i) =>
      h("th", { class: i === 1 ? "" : "num" }, t)))),
    h("tbody", {}, rows)));
}

function planCard(view) {
  const c = data.course, p = data.prediction, m = data.model, s = data.effective;
  const host = chartBox();
  const beyond = p.past_longest_at_m != null;
  const others = p.sensitivity.filter((o) => Math.abs(o.slowdown_pct - s.slowdown_pct) > 0.05);
  const node = card(
    cardHead([c.name, calc()],
      `${c.loops > 1 ? `${c.loops} loops of ${dist(c.loop_m)} = ` : ""}${dist(c.distance_m)}, +${elev(c.climb_m)} / −${elev(c.descent_m)}, ` +
      `${p.aid.length} aid station visit${p.aid.length === 1 ? "" : "s"}`),
    settingsRow(view),
    c.loops > 1 && c.start_end_gap_m > 1000 ? h("p", { class: "warn-text small" },
      `This file ends ${dist(c.start_end_gap_m)} from where it starts, so its loops won't join up. Check that it's a single loop.`) : null,
    h("div", { class: "tiles" },
      tile("Finish", hm(p.finish), { calc: true, cls: "hero-calc", sub: `${clockAt(s.start, p.finish)}; strong day ${hm(p.strong)}, tough day ${hm(p.tough)}` }),
      tile("Moving", hm(p.moving), { calc: true, sub: `flat pace at the start ${pace(p.flat_pace_speed)}` }),
      tile("Stops", hm(p.stops), { calc: true, sub: p.aid.length ? "change any station below" : `your usual ${m.stop_min_per_hour.toFixed(1)} min per hour` }),
      beyond ? tile("Past your longest run", `from ${dist(p.past_longest_at_m, 0)}`, { calc: true,
        sub: `your longest run was ${m.longest_hours.toFixed(1)} h moving` }) : null),
    others.length ? h("p", { class: "muted small" },
      `Finish time if you slow less or more after hour ${m.fatigue_from_hours}: ` +
      others.map((o) => `${o.slowdown_pct}%/h gives ${hm(o.moving + p.stops)}`).join(", ") +
      (beyond ? ". Past your longest run, this is the least certain part of the plan." : ".")) : null,
    legend([["line-swatch c8-swatch", `Elevation (${isImperial() ? "ft" : "m"})`], ["ref-swatch", "Aid stations (numbered as in the table)"]].concat(
      beyond ? [["ref-swatch limit-swatch", `${m.longest_hours.toFixed(1)} h moving: past your longest run`]] : [])),
    host,
    aidTable(view),
    h("p", { class: "muted small cond-note" },
      "Times are for a typical long day for you. " +
      (m.range ? `The strong-to-tough range is how 8 in 10 of your long runs compared with predictions made only from the runs before them ` +
        `(from ${pct(m.range.low)} faster to ${pct(m.range.high)} slower), applied to moving time. ` : "") +
      (beyond ? "Shaded rows are past your longest run. " : "") +
      "Darkness, altitude, how technical the trail is and your fitness on the day aren't modeled. See How it works for the method."));
  return [node, () => profileChart(host)];
}

function testsCard() {
  const m = data.model, r = m.range;
  const rows = data.tests.map((t) => {
    const miss = (a, p) => `${a < p ? "−" : "+"}${pct(Math.log(a / p))}`;
    const marks = t.marks.map((k) => Math.abs(k.predicted - k.actual) / 60).sort((a, b) => a - b);
    const shaped = t.marks.map((k) => Math.abs(k.predicted_scaled - k.actual) / 60).sort((a, b) => a - b);
    const mid = (v) => (v.length ? `${Math.round((v[Math.floor((v.length - 1) / 2)] + v[Math.ceil((v.length - 1) / 2)]) / 2)} min` : "—");
    return h("tr", {},
      h("td", {}, h("a", { href: `#activity/${t.id}` }, t.name), h("span", { class: "sub" }, `${day(t.date)}, ${dist(t.distance_m)}, +${elev(t.climb_m)}, ${temp(t.temp_c)}`)),
      h("td", { class: "num" }, hm(t.predicted_moving)), h("td", { class: "num" }, hm(t.actual_moving)),
      h("td", { class: "num" }, miss(t.actual_moving, t.predicted_moving)),
      h("td", { class: "num" }, `${hm(t.predicted_finish)} / ${hm(t.actual_finish)}`),
      h("td", { class: "num" }, `${mid(marks)} (${mid(shaped)})`),
      h("td", {}, t.in_range == null ? "—" : t.in_range ? "inside" : "outside"));
  });
  return card(
    cardHead(["How well it predicts", calc()], "Two races, predicted by a model that never saw them (not in the fit, not in the temperature model)"),
    data.tests.length ? h("div", { class: "table-wrap" }, h("table", {},
      h("thead", {}, h("tr", {}, ["Run", "Predicted moving", "Actual moving", "Actual vs predicted", "Finish: predicted / actual",
        `Miss at each 5 ${distUnit()} (finish known)`, "Range"].map((t, i) => h("th", { class: i && i < 6 ? "num" : "" }, t)))),
      h("tbody", {}, rows))) : h("p", { class: "muted" }, "The test runs aren't in your data."),
    h("p", { class: "muted small cond-note" },
      (r ? `${r.runs} of your runs of 4+ hours (the ones with enough runs before them), each predicted only from those earlier runs: ` +
        `typical miss ${pct(r.typical_miss)}; ` +
        `8 in 10 landed between ${pct(r.low)} faster and ${pct(r.high)} slower than predicted. ` : "") +
      "\"Finish known\" is the miss at each mark once the total is right: how well the plan spreads time along the course. " +
      `The plan above learns from all ${m.runs} of your outdoor runs, including these two.`),
    m.checks.length ? h("details", { class: "plan-checks" },
      h("summary", { class: "small" }, `Each long run, predicted from the runs before it (${m.checks.length})`),
      h("div", { class: "table-wrap" }, h("table", {},
        h("thead", {}, h("tr", {}, ["Run", "Predicted moving", "Actual moving", "Actual vs predicted"].map((t, i) => h("th", { class: i ? "num" : "" }, t)))),
        h("tbody", {}, m.checks.map((c) => h("tr", {},
          h("td", {}, h("a", { href: `#activity/${c.id}` }, day(c.date))), h("td", { class: "num" }, hm(c.predicted)),
          h("td", { class: "num" }, hm(c.actual)),
          h("td", { class: "num" }, `${c.actual < c.predicted ? "−" : "+"}${pct(Math.log(c.actual / c.predicted))}`))))))) : null);
}

function render(view) {
  const parts = [card(cardHead(["Race plan", calc()],
    "How long a course would take you, and when you'd reach each aid station, learned from your own runs"), dropZone(view),
    data.course && data.course.tracks > 1
      ? h("p", { class: "muted small" }, `This file has ${data.course.tracks} tracks; they're joined in the order they appear.`) : null,
    data.course && data.course.skipped_waypoints.length
      ? h("p", { class: "muted small" }, `Waypoints not on the course, so left out: ${data.course.skipped_waypoints.join(", ")}.`) : null)];
  let draw = () => {};
  if (!data.model) {
    parts.push(card(h("p", { class: "muted" }, "Not enough long runs yet: the plan needs at least 10 runs of 3 hours or more, with their original files.")));
  } else if (data.prediction) {
    const [node, drawChart] = planCard(view);
    parts.push(node);
    draw = drawChart;
  }
  if (data.model) parts.push(testsCard());
  view.replaceChildren(...parts);
  draw();
}

export async function racePlan(view) {
  if (!data) {   // the first visit after new runs fits the model, which takes a few seconds
    view.replaceChildren(card(h("p", { class: "muted" }, h("span", { class: "spinner", "aria-hidden": "true" }),
      "Learning from your runs… (a few seconds the first time after a sync)")));
  }
  data = await api("/api/raceplan");
  render(view);
}
