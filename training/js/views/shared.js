// Pieces used by several pages: the activity table and weekly volume.

import { h } from "../core/dom.js";
import { clock, day, dist, distUnit, distValue, hours, pace, paceSeconds, paceValue, round, secs, shortDay, speed, temp, tempStep, tempStepLabel, typeName } from "../core/format.js";
import { columns, lines } from "../ui/charts.js";
import { calc, card, cardHead, cell, chartBox, legend, linkRow, segmented, SPORT_CLS, table, tile } from "../ui/components.js";

// Running shows pace, everything else speed.
export const paceOrSpeed = (a) => (a.sport === "running" ? pace(a.avg_speed) : speed(a.avg_speed));

export function activityTable(rows, sortKey) {
  return table(
    [["Date"], ["Activity"], ["Type"], ["Distance", "num"], ["Time", "num"], ["Pace / speed", "num"], [["Adj. pace", calc()], "num"],
     ["Avg HR", "num"], ["Avg power", "num"], ["Load", "num"]],
    rows.map((a) => linkRow([
      cell(day(a.start_local), a.start_local, ""),
      h("td", { class: "wrap" }, h("i", { class: `swatch ${SPORT_CLS[a.sport]}` }), " ", a.name || typeName(a.type_key)),
      cell(typeName(a.type_key), null, "muted"),
      cell(a.distance ? dist(a.distance, 2) : "—", a.distance),
      cell(clock(a.duration), a.duration),
      cell(a.distance ? paceOrSpeed(a) : "—", a.sport === "running" && a.avg_speed ? -a.avg_speed : a.avg_speed),
      cell(a.adj_speed ? pace(a.adj_speed) : "—", a.adj_speed ? -a.adj_speed : null),
      cell(round(a.avg_hr), a.avg_hr),
      cell(a.avg_power ? `${round(a.avg_power)} W` : "—", a.avg_power),
      cell(round(a.training_load), a.training_load),
    ], `#activity/${a.id}`)),
    "No activities yet.", sortKey);
}

export function weeklyDistance(host, weeks, cls) {
  columns(host, {
    label: `Weekly distance (${distUnit()})`, labels: weeks.map((w) => shortDay(w.week)),
    series: [{ cls, values: weeks.map((w) => distValue(w.distance)) }],
    yFormat: (v) => `${v}`,
    tooltip: (i) => [`Week of ${shortDay(weeks[i].week)}`, [[cls, "Distance", dist(weeks[i].distance)],
      [null, "Time", hours(weeks[i].duration)], [null, "Activities", String(weeks[i].count)]]],
  });
}

// ---- pace by grade (computed; src/hills.py)
export function hillsCard(m) {
  if (!m) return null;
  const host = chartBox(), zoomHost = h("div"), v = m.flat_speed;
  let zoom = "all";
  const minusSign = (s) => (s < 0 ? "−" : "+");
  const delta = (s) => `${minusSign(s)}${clock(Math.abs(s))} /${distUnit()}`;
  const grade = (g) => (g === 0 ? "Flat" : `${g < 0 ? "−" : "+"}${Math.abs(g)}%`);
  const at = (g) => m.curve.find((p) => p.grade === g);
  const cost = (e) => paceSeconds(v, e);
  const range = (p) => `95% range ${delta(cost(p.high))} to ${delta(cost(p.low))}`;       // a bigger effect = faster = less time
  const uphill = (g) => (at(g) ? tile(`${g}% uphill`, delta(cost(at(g).effect)), { calc: true, sub: range(at(g)) }) : null);
  const best = at(m.fastest_grade), check = m.surface_check;
  const shared = check.one_curve_error <= check.two_curve_error;
  const pct = (e) => `${(e * 100).toFixed(2)}%`;
  const effort = m.effort_check;
  const card_ = card(
    cardHead(["Pace by grade", calc()],
      `How much faster or slower you go on each grade than on the flat, hiking included, learned from ${m.fit.runs} of your outdoor runs.`, zoomHost),
    h("div", { class: "tiles" },
      tile("Fastest downhill", delta(cost(best.effect)), { calc: true, sub: `at ${grade(best.grade)}; ${range(best)}` }),
      m.break_even_grade != null
        ? tile("Downhills stop helping", `${grade(Math.round(m.break_even_grade))} grade`, { calc: true, sub: "steeper than this is slower than flat" }) : null,
      uphill(6), uphill(10), uphill(20)),
    h("p", { class: "muted small" }, `Same-effort numbers are at your typical flat pace of ${pace(v)}, at the same heart rate and time into the run.`),
    legend([["line-swatch calc-swatch", "Same effort"], ["band-swatch calc-band-swatch", "95% range"],
      m.road ? ["line-swatch c1-swatch", "Actual, road"] : null, m.trail ? ["line-swatch c2-swatch", "Actual, trail"] : null].filter(Boolean)),
    host,
    h("p", { class: "muted small cond-note" },
      `Up = slower, down = faster. Model: ${m.fit.segments.toLocaleString()} sections of about 200 m, each compared only with the rest of the same run. ` +
      `"Actual" is the plain median pace at each grade versus the flat, so it also includes effort, fatigue and terrain. ` +
      (shared
        ? `Road and trail share one same-effort curve: on runs held out of the fit, separate curves predicted no better (typical error ${pct(check.two_curve_error)} versus ${pct(check.one_curve_error)}). `
        : `On runs held out of the fit, separate road and trail curves now predict slightly better (typical error ${pct(check.two_curve_error)} versus ${pct(check.one_curve_error)}), so one shared curve is a simplification. `) +
      "Steep numbers run higher than the hill costs above, which count running only. " +
      (m.mostly_hiking_grade != null ? `From ${grade(m.mostly_hiking_grade)} up, nearly all your sections are hiking, so that part of the line is your hiking pace. ` : "") +
      (effort ? `Read steep climbs as approximate, since the cost depends on effort: at ${grade(effort.grade)}, ${delta(cost(effort.easier))} under ${effort.hr} bpm and ${delta(cost(effort.harder))} at ${effort.hr} or above. ` : "") +
      "Terrain isn't known section by section, so rougher steep ground counts as grade. See How it works for the method."));
  const lookup = (o) => Object.fromEntries((o ? o.points : []).map((p) => [p.grade, p]));
  const road = lookup(m.road), trail = lookup(m.trail);
  const allGrades = [...new Set([...m.curve.map((p) => p.grade), ...Object.keys(road).map(Number), ...Object.keys(trail).map(Number)])].sort((a, b) => a - b);
  const actual = (o, points, g) => (points[g] ? paceValue(points[g].speed) - paceValue(o.flat_speed) : null);
  const draw = () => {
    zoomHost.replaceChildren(segmented([["all", "All grades"], ["gentle", "Up to ±12%"]], zoom, (k) => { zoom = k; draw(); }, "Grades shown"));
    const grades = zoom === "all" ? allGrades : allGrades.filter((g) => Math.abs(g) <= 12);
    lines(host, {
      label: "Pace change by grade: same effort, and actual on road and trail", labels: grades.map(grade), height: 340, includeZero: true, timeAxis: true, yTicks: 6,
      yFormat: (s) => (s === 0 ? "0" : `${minusSign(s)}${clock(Math.abs(s))}`),
      xTick: (i) => grades[i] % (zoom === "all" ? 10 : 4) === 0, refX: grades.indexOf(0),
      band: { cls: "calc-band", lo: grades.map((g) => (at(g) ? cost(at(g).high) : null)), hi: grades.map((g) => (at(g) ? cost(at(g).low) : null)) },
      series: [
        ...(m.road ? [{ cls: "c1 thin", values: grades.map((g) => actual(m.road, road, g)), label: "Road" }] : []),
        ...(m.trail ? [{ cls: "c2 thin", values: grades.map((g) => actual(m.trail, trail, g)), label: "Trail" }] : []),
        { cls: "c7", values: grades.map((g) => (at(g) ? cost(at(g).effect) : null)), label: "Same effort", labelBelow: true },
      ],
      tooltip: (i) => {
        const g = grades[i], p = at(g);
        return [g === 0 ? "Flat" : `${grade(g)} grade`, [
          ...(p ? [["calc-swatch", "Same effort", delta(cost(p.effect))], [null, "95% range", `${delta(cost(p.high))} to ${delta(cost(p.low))}`]] : []),
          ...(road[g] ? [["c1-swatch", "Actual, road", delta(actual(m.road, road, g))]] : []),
          ...(trail[g] ? [["c2-swatch", "Actual, trail", delta(actual(m.trail, trail, g))]] : []),
          ...(p ? [[null, "Hiking", `${Math.round(p.hiking * 100)}% of sections`]] : []),
          [null, "Sections, runs", p ? `${p.segments.toLocaleString()}, ${p.runs}` : "—"],
        ]];
      },
    });
  };
  return [card_, draw];
}

// ---- conditions-adjusted pace (computed; src/conditions.py)
export function conditionsCard(c) {
  if (!c) return null;
  const v = c.ref_speed, step = tempStep();
  const cost = (e) => paceSeconds(v, e);
  const range = (e) => `95% range ${secs(cost(e.high))} to ${secs(cost(e.low))}`;   // a bigger effect = faster = fewer seconds
  const warm = { value: c.per_degree.warm.value * step, low: c.per_degree.warm.low * step, high: c.per_degree.warm.high * step };
  const cold = { value: c.per_degree.cold.value * step, low: c.per_degree.cold.low * step, high: c.per_degree.cold.high * step };
  const seriesHost = chartBox(), tempHost = chartBox();
  const g = c.garmin_agreement;
  const card_ = card(
    cardHead(["Conditions-adjusted pace", calc()],
      `What each run's effort would have produced on flat ground at ${temp(c.ref_c)} (watch reading), learned from ${c.fit.runs} of your outdoor runs.`),
    h("div", { class: "tiles" },
      tile(`Heat, per ${tempStepLabel()} warmer`, secs(cost(warm.value)), { calc: true, sub: `above ${temp(c.ref_c)}; ${range(warm)}` }),
      tile(`Cold, per ${tempStepLabel()} cooler`, secs(cost(cold.value)), { calc: true, sub: `below ${temp(c.ref_c)}; fewer runs, so less certain` }),
      tile("3% uphill", secs(cost(c.hills.up3)), { calc: true, sub: `5%: ${secs(cost(c.hills.up5))}, 8%: ${secs(cost(c.hills.up8))}` }),
      tile("5% downhill", secs(cost(c.hills.down5)), { calc: true, sub: `8%: ${secs(cost(c.hills.down8))}, 12%: ${secs(cost(c.hills.down12))}` }),
      tile("Trail terrain", secs(cost(c.trail.value)), { calc: true, sub: "same effort, versus road" }),
      tile("Each hour into a run", secs(cost(c.drift_per_hour.value)), { calc: true, sub: "same heart rate (drift)" })),
    h("p", { class: "muted small" }, `Costs are at your typical pace of ${pace(v)}, at the same heart rate.`),
    h("h3", {}, "Your runs, actual and adjusted"),
    legend([["line-swatch c8-swatch", "Actual moving pace"], ["line-swatch calc-swatch", "Conditions-adjusted pace"]]),
    seriesHost,
    h("h3", {}, "How temperature changes your pace"),
    tempHost,
    h("p", { class: "muted small cond-note" },
      `Model: ${c.fit.segments.toLocaleString()} one-minute segments explain ${Math.round(c.fit.r2 * 100)}% of the variation in speed. ` +
      (g ? `Check: with only hills removed, it lands within ${Math.abs(Math.round((g.median - 1) * 1000) / 10)}% of Garmin's own grade-adjusted pace on the median run (${g.runs} runs). ` : "") +
      "Temperatures are the watch's readings, which run warmer than the air. See How it works for the method."));
  const runs = c.runs;
  const draw = () => {
    lines(seriesHost, {
      label: "Actual and conditions-adjusted pace", labels: runs.map((r) => shortDay(r.date)), reversed: true, includeZero: false, timeAxis: true,
      yFormat: (s) => clock(s), height: 240,
      series: [{ cls: "c8 thin", values: runs.map((r) => paceValue(r.actual)) }, { cls: "c7", values: runs.map((r) => paceValue(r.adjusted)) }],
      tooltip: (i) => {
        const r = runs[i];
        return [r.name || "Run", [[null, "Date", day(r.date)], [null, "Watch temperature", temp(r.temp_c)],
          ["c8-swatch", "Actual", pace(r.actual)], [null, "Hills", secs(paceValue(r.hills_removed) - paceValue(r.actual))],
          [null, "Temperature", secs(paceValue(r.heat_removed) - paceValue(r.actual))], ["calc-swatch", "Adjusted", pace(r.adjusted)]]];
      },
      onClick: (i) => { location.hash = `#activity/${runs[i].id}`; },
    });
    const pts = c.temp_curve;
    lines(tempHost, {
      label: "Pace change by temperature", labels: pts.map((p) => temp(p.c)), height: 200, includeZero: true,
      yFormat: (s) => `${s > 0 ? "+" : ""}${Math.round(s)} s`,
      refLines: [{ value: 0, label: `reference ${temp(c.ref_c)}` }],
      series: [{ cls: "c7", values: pts.map((p) => cost(p.effect)) }],
      tooltip: (i) => [`${temp(pts[i].c)} on the watch`, [["calc-swatch", "Pace versus the reference", secs(cost(pts[i].effect))]]],
    });
  };
  return [card_, draw];
}
