// Overview: insights and suggestions, today's fitness and form, this week against your usual, recovery, weekly load and recent workouts.

import { api } from "../core/api.js";
import { h } from "../core/dom.js";
import { hours, round, shortDay } from "../core/format.js";
import { columns, lines } from "../ui/charts.js";
import { calc, card, cardHead, chartBox, legend, SPORT_CLS, SPORT_NAME, tile } from "../ui/components.js";
import { deckPanel } from "../features/decks.js";
import { activityTable } from "./shared.js";

export function formWord(form) {
  if (form == null) return "";
  if (form > 15) return "Very fresh: little recent training";
  if (form > 5) return "Fresh";
  if (form > -10) return "Balanced";
  if (form > -30) return "Training hard: building fitness";
  return "Very fatigued: consider an easier few days";
}

export function weeklyLoad(host, weeks) {
  const sports = ["running", "cycling", "other"];
  columns(host, {
    label: "Weekly training load by sport", stacked: true, labels: weeks.map((w) => shortDay(w.week)),
    series: sports.map((s) => ({ cls: SPORT_CLS[s], values: weeks.map((w) => w.load[s]) })),
    tooltip: (i) => [`Week of ${shortDay(weeks[i].week)}`, [
      ...sports.map((s) => [SPORT_CLS[s], SPORT_NAME[s], round(weeks[i].load[s])]),
      [null, "Activities", String(weeks[i].count)], [null, "Time", hours(weeks[i].duration)]]],
  });
}

export async function overview(view) {
  const [d, insights, suggestions] = await Promise.all([api("/api/overview"), deckPanel("insights"), deckPanel("suggestions")]);
  const t = d.today || {}, w = d.this_week || { load: {} }, u = d.usual_week, r = d.recovery.summary;
  const weekLoad = Object.values(w.load || {}).reduce((a, b) => a + b, 0);
  const fitnessHost = chartBox(), weeksHost = chartBox();
  const recovery = [
    ["HRV (7-day avg)", "ms", "hrv"], ["Resting HR", "bpm", "resting_hr"],
    ["Sleep", "h", "sleep_hours"], ["Body Battery high", "", "body_battery_high"],
  ];
  view.replaceChildren(
    insights,
    suggestions,
    h("div", { class: "tiles" },
      tile("Fitness", round(t.fitness), { cls: "hero", calc: true, sub: "42-day average of daily training load", hint: "How much training your body is used to." }),
      tile("Fatigue", round(t.fatigue), { sub: "7-day average", calc: true }),
      tile("Form", (t.form > 0 ? "+" : "") + round(t.form), { sub: formWord(t.form), calc: true }),
      tile("This week", `${w.count || 0} ${w.count === 1 ? "activity" : "activities"}`, { sub: `${hours(w.duration)}, usual ${hours(u.duration)}` }),
      tile("Load this week", round(weekLoad), { sub: `usual ${round(u.load)} per week` })),
    card(cardHead(["Fitness and fatigue", calc()], "Last 6 months. Form is the gap between them: fitness minus fatigue."),
      legend([["line-swatch s1", "Fitness"], ["line-swatch s2", "Fatigue"]]), fitnessHost),
    h("div", { class: "grid-2" },
      card(cardHead("Weekly training load", "By sport, last 26 weeks"),
        legend([["c1", "Running"], ["c2", "Cycling"], ["c8", "Other"]]), weeksHost),
      card(cardHead("Recovery", "Last 7 days vs your 60-day average", h("a", { href: "#recovery" }, "Details")),
        h("div", { class: "tiles" }, recovery.map(([label, unit, key]) => {
          const s = r[key], digits = unit === "h" ? 1 : 0;
          return tile(label, s.week == null ? "—" : `${round(s.week, digits)} ${unit}`,
            { sub: s.baseline == null ? "No data yet" : `usual ${round(s.baseline, digits)} ${unit}` });
        })))),
    card(cardHead("Recent activities", null, h("a", { href: "#activities" }, "All activities")), activityTable(d.recent, "recent")),
  );
  const series = d.fitness;
  lines(fitnessHost, {
    label: "Fitness and fatigue", labels: series.map((p) => shortDay(p.date)),
    series: [{ cls: "s1", values: series.map((p) => p.fitness) }, { cls: "s2", values: series.map((p) => p.fatigue) }],
    tooltip: (i) => [shortDay(series[i].date), [["s1", "Fitness", round(series[i].fitness)], ["s2", "Fatigue", round(series[i].fatigue)],
      [null, "Form", round(series[i].form)], [null, "Load that day", round(series[i].load)]]],
  });
  weeklyLoad(weeksHost, d.weeks);
}
