// Activities: every workout, searchable and filterable, sorted on the server, 50 per page.

import { api } from "../core/api.js";
import { debounce, h } from "../core/dom.js";
import { dist, hours, round, typeName } from "../core/format.js";
import { card, control } from "../ui/components.js";
import { makeSortable } from "../ui/sort.js";
import { activityTable } from "./shared.js";

const SORT_FOR = { Date: "start_local", Activity: "name", Distance: "distance", Time: "duration", "Pace / speed": "avg_speed",
  "Avg HR": "avg_hr", "Avg power": "avg_power", Load: "training_load" };

export async function activities(view, arg = "") {
  const f = Object.fromEntries(new URLSearchParams(arg));
  const d = await api("/api/activities", f);
  const update = (changes) => {
    const next = Object.fromEntries(Object.entries({ ...f, offset: "", ...changes }).filter(([, v]) => v));
    location.hash = "#activities/" + new URLSearchParams(next).toString();
  };
  const search = h("input", { type: "search", placeholder: "Name or type", value: f.q || "" });
  search.addEventListener("input", debounce(() => update({ q: search.value.trim() }), 400));
  const select = (key, options) => {
    const el = h("select", {}, options.map(([v, label]) => h("option", { value: v, selected: (f[key] || "") === v ? "" : null }, label)));
    el.addEventListener("change", () => update({ [key]: el.value }));
    return el;
  };
  const dateInput = (key) => {
    const el = h("input", { type: "date", value: f[key] || "" });
    el.addEventListener("change", () => update({ [key]: el.value }));
    return el;
  };
  const tableBox = activityTable(d.rows);
  const t = tableBox.querySelector("table");
  // Header clicks sort all matching activities on the server, not just this page.
  const [sortCol, sortDir] = (f.sort || "start_local_desc").split(/_(?=asc$|desc$)/);
  const label = Object.keys(SORT_FOR).find((k) => SORT_FOR[k] === sortCol);
  makeSortable(t, "activities", { only: Object.keys(SORT_FOR), current: label && { label, dir: sortDir },
    onSort: (lab, dir) => update({ sort: `${SORT_FOR[lab]}_${dir}` }) });
  const offset = d.offset, end = Math.min(offset + d.rows.length, d.count);
  view.replaceChildren(card(
    h("div", { class: "controls" },
      control("Search", search),
      control("Sport", select("sport", [["", "All"], ["running", "Running"], ["cycling", "Cycling"], ["other", "Other"]])),
      control("Type", select("type_key", [["", "All types"], ...d.types.map((k) => [k, typeName(k)])])),
      control("From", dateInput("from")), control("To", dateInput("to")),
      h("div", { class: "control-buttons" }, h("button", { type: "button", onclick: () => { location.hash = "#activities"; } }, "Clear"))),
    h("p", { class: "muted small" }, `${d.count.toLocaleString()} activities, ${dist(d.distance, 0)}, ${hours(d.duration)}, load ${round(d.load)}`),
    tableBox,
    h("div", { class: "pager" },
      h("button", { type: "button", disabled: offset === 0 ? "" : null, onclick: () => update({ offset: String(Math.max(0, offset - d.limit)) }) }, "Previous"),
      h("span", { class: "muted small" }, d.count ? `${offset + 1}–${end} of ${d.count.toLocaleString()}` : ""),
      h("button", { type: "button", disabled: end >= d.count ? "" : null, onclick: () => update({ offset: String(offset + d.limit) }) }, "Next")),
  ));
  if (f.q) { search.focus(); search.setSelectionRange(search.value.length, search.value.length); }
}
