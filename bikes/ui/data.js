// Geometry data: loading static/geometry.json and the helpers every other module uses to read it.
import { rowFor } from '../frame.js';

export { rowFor };

// The measurements shown in the tables, in order: [field, name, unit].
export const ROWS = [
  ['stack', 'Stack', 'mm'], ['reach', 'Reach', 'mm'], ['top_tube_horiz', 'Top tube (horizontal)', 'mm'],
  ['seat_tube', 'Seat tube', 'mm'], ['head_tube', 'Head tube', 'mm'], ['head_tube_angle', 'Head tube angle', '°'],
  ['seat_tube_angle', 'Seat tube angle', '°'], ['wheelbase', 'Wheelbase', 'mm'], ['front_center', 'Front center', 'mm'],
  ['chainstay', 'Chainstay', 'mm'], ['bb_drop', 'BB drop', 'mm'], ['bb_height', 'BB height', 'mm'],
  ['fork_rake', 'Fork rake', 'mm'], ['trail', 'Trail', 'mm'], ['standover', 'Standover', 'mm'],
];
export const NAME = Object.fromEntries(ROWS.map(([k, n]) => [k, n]));

export const EXPLAIN = {
  stack: 'straight up from the center of the bottom bracket to the height of the top of the head tube.',
  reach: 'straight forward from the center of the bottom bracket to the top of the head tube.',
  top_tube_horiz: 'level, from the seat tube line (extended if needed) to the top of the head tube, at head-tube-top height.',
  seat_tube: 'along the seat tube, from the center of the bottom bracket to the top of the seat tube.',
  head_tube: 'along the head tube, from its top to its bottom.',
  head_tube_angle: 'between the steering axis and the ground. Steeper (bigger) turns quicker.',
  seat_tube_angle: 'between the seat tube line and the ground, behind the bottom bracket.',
  wheelbase: 'level, from the rear axle to the front axle.',
  front_center: 'straight from the center of the bottom bracket to the front axle.',
  chainstay: 'straight from the center of the bottom bracket to the rear axle.',
  bb_drop: 'how far the bottom bracket sits below the line joining the two axles.',
  bb_height: 'from the ground up to the center of the bottom bracket (depends on tire size).',
  fork_rake: 'how far the front axle sits ahead of the steering axis, measured square to the axis.',
  trail: 'on the ground, from where the tire touches to where the steering axis meets the ground. More trail = steadier.',
  standover: 'height of the top tube above the ground. Not drawn on the bike: charts rarely say exactly where it is measured.',
};
export const DEFAULT_EXPLAIN = 'Point at a measurement to see where it is measured from and to.';
export const DERIVED_TIP = "Computed from the other numbers, not on the brand's chart";

export const CATEGORIES = [
  ['race', 'Race'], ['aero', 'Aero'], ['endurance', 'Endurance'], ['allroad', 'All-road'], ['gravel', 'Gravel'],
  ['tt', 'TT'], ['track', 'Track'], ['other', 'Touring and other'],
];
export const CATEGORY_NAME = Object.fromEntries(CATEGORIES);

export const db = { models: [], byId: new Map() };

export async function load(url = 'geometry.json') {
  const data = await (await fetch(url)).json();
  db.models = data.models;
  db.byId = new Map(data.models.map((m) => [m.id, m]));
  return db;
}

export const modelById = (id) => db.byId.get(id) ?? null;
export const title = (m) => `${m.brand} ${m.model}`;
export const val = (m, k, i) => m.geometry[k]?.[i] ?? null;

// A field is "derived" for a model when build_geometry.py filled it in (rather than read it off the chart).
export const isDerived = (m, k) => (m.derived ?? []).includes(k);

export function fmt(k, x) {
  if (x == null || Number.isNaN(x)) return '–';
  return k.endsWith('angle') ? x.toFixed(1) + '°' : String(Math.round(x));
}
export function fmtDelta(k, d) {
  if (d == null || Number.isNaN(d)) return '';
  const r = k.endsWith('angle') ? Math.round(d * 10) / 10 : Math.round(d);
  if (r === 0) return '<span class="same">same</span>';
  const txt = k.endsWith('angle') ? r.toFixed(1) : r;
  return `<span class="${r > 0 ? 'up' : 'down'}">${r > 0 ? '+' : '−'}${String(txt).replace('-', '')}</span>`;
}

export const signed = (d) => `${Math.round(d) > 0 ? '+' : Math.round(d) < 0 ? '−' : '±'}${Math.abs(Math.round(d))}`;

// The size whose stack and reach sit closest to a given (stack, reach): how a rider would pick a size on another model.
export function nearestSize(m, stack, reach) {
  let best = 0, bestD = Infinity;
  m.sizes.forEach((_, i) => {
    const d = Math.hypot(m.geometry.stack[i] - stack, m.geometry.reach[i] - reach);
    if (d < bestD) { bestD = d; best = i; }
  });
  return best;
}

// A sensible first size for a model: 56 if it has one, else the middle size.
export function defaultSize(m) {
  const i = m.sizes.indexOf('56');
  return i >= 0 ? i : Math.floor((m.sizes.length - 1) / 2);
}

// Every model/size as a flat list of points, for the stack/reach map and the "near this one" list.
export function allFrames() {
  const out = [];
  for (const m of db.models) {
    m.sizes.forEach((s, i) => out.push({ m, i, stack: m.geometry.stack[i], reach: m.geometry.reach[i] }));
  }
  return out;
}

export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
