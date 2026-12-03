// Cycling: weekly distance, power curve (computed from your FIT files), zones, recent rides.

import { api } from "../core/api.js";
import { h } from "../core/dom.js";
import { day, distUnit, round, windowName } from "../core/format.js";
import { hbars, lines } from "../ui/charts.js";
import { calc, card, cardHead, chartBox, legend } from "../ui/components.js";
import { activityTable, weeklyDistance } from "./shared.js";
import { zoneRows } from "./running.js";

export async function cycling(view) {
  const d = await api("/api/cycling");
  const weeksHost = chartBox(), curveHost = chartBox(), hrHost = chartBox(), powerHost = chartBox();
  const all = d.power_curve.all_time, recent = d.power_curve.last_90_days;
  const windows = Object.keys(all).map(Number);
  const note = d.analyzed < d.total
    ? `Computed from ${d.analyzed} of ${d.total} rides so far; the rest fill in as original files finish downloading.`
    : "Your best average power for each duration, computed from the original recordings.";
  view.replaceChildren(
    card(cardHead(`Weekly distance (${distUnit()})`, "Last 26 weeks"), weeksHost),
    card(cardHead(["Power curve", calc()], note), legend([["line-swatch s1", "All time"], ["line-swatch s2", "Last 90 days"]]), curveHost),
    h("div", { class: "grid-2" },
      card(cardHead("Time in heart-rate zones", `Cycling, last ${d.zones.days} days`), hrHost),
      card(cardHead("Time in power zones", `Cycling, last ${d.zones.days} days`), powerHost)),
    card(cardHead("Recent rides", null, h("a", { href: "#activities/sport=cycling" }, "All rides")), activityTable(d.recent, "rides")),
  );
  weeklyDistance(weeksHost, d.weeks, "c2");
  if (windows.length) {
    lines(curveHost, {
      label: "Power curve", labels: windows.map(windowName), includeZero: true, yFormat: (v) => `${v} W`,
      series: [{ cls: "s1", dots: true, values: windows.map((w) => all[w].watts) },
               { cls: "s2", dots: true, values: windows.map((w) => (recent[w] ? recent[w].watts : null)) }],
      tooltip: (i) => {
        const a = all[windows[i]], r = recent[windows[i]];
        return [`Best ${windowName(windows[i])}`, [["s1", `All time (${day(a.date)})`, `${round(a.watts)} W`],
          ["s2", r ? `Last 90 days (${day(r.date)})` : "Last 90 days", r ? `${round(r.watts)} W` : "—"]]];
      },
      onClick: (i) => { location.hash = `#activity/${all[windows[i]].id}`; },
    });
  } else {
    curveHost.append(h("p", { class: "empty-note" }, "No power data yet. It appears once ride files are downloaded and analyzed."));
  }
  hbars(hrHost, zoneRows(d.zones.hr), { label: "Hours in each heart-rate zone" });
  hbars(powerHost, zoneRows(d.zones.power), { label: "Hours in each power zone" });
}
