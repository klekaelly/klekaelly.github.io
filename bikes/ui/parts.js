// The Parts tab, and the parts drawn on the bike (static/parts3d.js through addBikePart in ui/bike.js).
//
// Choices live in state.setup (ui/state.js) and change only through setSetup(), which emits 'setup'.
// Keys this tab writes (a missing or null key = the default for this bike, see choices()):
//   groupset (id), rings (index into the groupset's chainrings), cassette (name),
//   crankPick: null = follow the Fit tab's crank if it set one, else the size rule; 'size' = the size rule even when
//              the fit gave one; a number = that length,
//   rim ('700c' | '650b'), tire (mm), rimDepth ('shallow' | '35' | '45' | '60'),
//   cockpit (integrated cockpit id, null = separate stem and bar) + cockpitCombo (index into its combos),
//   stem {length, angle}, spacers, bar {width, reach, drop, roll}  (the Fit tab may write stem and spacers too),
//   saddle {height, setback, tilt, type} (height/setback: also written by the Fit tab's Apply; type: components.json
//   saddles), cleat {fore, stance} (the rider's feet: fit.js foot()),
//   cmp: {groupset, rings, cassette} for the "compare gearing" ladder, or {off: true}; cadence (rpm).
// Keys read but never written here: crank / fitCrank (the Fit tab's crank, mm); an older saddle [x, y] point or
// saddleHeight + setback.
// state.showParts turns the 3D parts off (the frame builder's own wheels come back).
//
// Ghost bike: frame, its own simple wheels, and the cockpit + saddle in the ghost material (same stem, spacers and
// saddle height as this bike), so the two hand positions can be compared without a second drivetrain.
import * as THREE from 'three';
import { state, on, emit, setSetup, remember, recall } from './state.js';
import { addBikePart } from './bike.js';
import { addMaterials, camera } from './scene.js';
import { redraw, stage } from './stage.js';
import { addUrlPart } from './url.js';
import { rowFor, esc, signed } from './data.js';
import { framePoints } from '../frame.js';
import { addParts, configFor, partMaterials, partPoints } from '../parts3d.js';
import * as G from '../gears.js';
import { saddlePoint, toeOverlap as fitToeOverlap } from '../fit.js';

const $ = (s) => document.querySelector(s);
export let comps = null;   // components.json

export async function loadComponents(url = 'components.json') {
  comps = await (await fetch(url)).json();
  return comps;
}

// ---------- choices: state.setup + defaults for this bike ----------
// Typical stock big rings: Shimano road 52/36, SRAM road 48/35, gravel 2x 48/31 (GRX), 1x 40.
const PREF_RINGS = { Shimano: [52, 50, 48, 46, 40], SRAM: [48, 46, 50, 52, 40] };
const nearest = (list, x) => list.reduce((b, v) => (Math.abs(v - x) < Math.abs(b - x) ? v : b), list[0]);
const groupset = (id) => comps.groupsets.find((g) => g.id === id);
function defaultRings(gs, pref = PREF_RINGS[gs.brand] ?? PREF_RINGS.Shimano) {
  const big = pref.find((p) => gs.chainrings.some((r) => r[0] === p));
  return Math.max(0, gs.chainrings.findIndex((r) => r[0] === big));
}
// The cassette whose biggest cog is closest to 33 teeth: a typical stock road range (1x: the smaller of the two).
const defaultCassette = (gs) => gs.cassettes.reduce((b, c) => (Math.abs(c.cogs.at(-1) - 33) < Math.abs(b.cogs.at(-1) - 33) ? c : b)).name;
const defaultGroupset = (model) => (model?.category === 'gravel' ? 'shimano-grx-2x-12' : 'shimano-ultegra-r8100');
// Stock-like stem and bar for the size (illustrative, like the stock specs of most brands).
export const autoStem = (row) => Math.max(70, Math.min(130, 100 + 10 * Math.round((row.reach - 390) / 12)));
export const autoBar = (row) => (row.reach < 375 ? 380 : row.reach < 385 ? 400 : row.reach < 400 ? 420 : 440);
function defaultDepth(model) {
  const want = { aero: 60, race: 35, endurance: 35, allroad: 25, gravel: 25 }[model?.category] ?? 35;
  return comps.wheels.rim_depths.find((r) => r.depth === nearest(comps.wheels.rim_depths.map((d) => d.depth), want)).id;
}
const fitCrankOf = (s) => s.fitCrank ?? s.crank ?? null;

// The setup drawn on a bike: state.setup, unless a hook fills gaps (ui/rider.js: the fit's suggested stem, spacers,
// saddle and crank while the rider is shown, so the hands land on the hoods that are drawn).
let setupHook = null;
export function setSetupHook(fn) { setupHook = fn; }
const drawnSetup = (model, row) => (setupHook ? setupHook(model, row) : state.setup);

// Everything the tab shows, resolved for one bike. s = the drawn setup (state.setup + hook).
export function choices(model, row, s = drawnSetup(model, row)) {
  const gs = groupset(s.groupset) ?? groupset(defaultGroupset(model)) ?? comps.groupsets[0];
  const rings = Number.isInteger(s.rings) && gs.chainrings[s.rings] ? s.rings : defaultRings(gs);
  const cassette = gs.cassettes.some((c) => c.name === s.cassette) ? s.cassette : defaultCassette(gs);
  const fitCrank = fitCrankOf(s);
  const pick = typeof s.crankPick === 'number' ? s.crankPick : null;
  const crankFrom = pick != null ? 'you' : fitCrank != null && s.crankPick !== 'size' ? 'fit' : 'size';
  const crank = crankFrom === 'you' ? pick : crankFrom === 'fit' ? fitCrank : null;
  const ck = (s.cockpit && comps.cockpits.find((k) => k.id === s.cockpit)) || null;
  const stemAuto = autoStem(row);
  let combo = null;
  if (ck) {
    combo = Number.isInteger(s.cockpitCombo) && ck.combos[s.cockpitCombo] ? s.cockpitCombo
      : ck.combos.reduce((b, c, i) => (Math.abs(c.length - stemAuto) < Math.abs(ck.combos[b].length - stemAuto) ? i : b), 0);
  }
  let saddle = null;
  if (Array.isArray(s.saddle)) saddle = s.saddle;
  else if (s.saddle?.height ?? s.saddleHeight) saddle = saddlePoint(row, s.saddle?.height ?? s.saddleHeight, s.saddle?.setback ?? s.setback ?? null).point;
  const sTypes = comps.saddles?.types ?? [];
  const saddleType = sTypes.find((t) => t.id === s.saddle?.type) ?? sTypes.find((t) => t.id === comps.saddles?.default) ?? null;
  return {
    gs, rings, cassette, crank, crankFrom, fitCrank,
    rim: s.rim ?? model?.wheel?.size ?? '700c',
    tire: s.tire ?? nearest(comps.wheels.tire_widths, model?.wheel?.tire_mm ?? 28),
    rimDepth: s.rimDepth ?? defaultDepth(model),
    cockpit: ck, cockpitCombo: combo,
    stem: { length: s.stem?.length ?? stemAuto, angle: s.stem?.angle ?? -6 }, stemAuto: s.stem?.length == null, stemAutoLength: stemAuto,
    spacers: s.spacers ?? 15,
    bar: { width: s.bar?.width ?? autoBar(row), reach: s.bar?.reach ?? 80, drop: s.bar?.drop ?? 125,
           flare: model?.category === 'gravel' ? 12 : 0, roll: s.bar?.roll ?? 0 },
    barAuto: s.bar?.width == null,
    saddle, saddleType, saddleTilt: s.saddle?.tilt ?? 0, saddleOwn: s.saddle?.own === true,
    cleat: { fore: s.cleat?.fore ?? 0, stance: s.cleat?.stance ?? 0 },
  };
}

// configFor() input for parts3d from the resolved choices.
export function configOf(model, row, s = drawnSetup(model, row)) {
  const c = choices(model, row, s);
  const cfg = configFor(comps, row, {
    groupset: c.gs.id, rings: c.rings, cassette: c.cassette, crank: c.crank, rim: c.rim, tire: c.tire,
    rimDepth: c.rimDepth, stem: c.stem, spacers: c.spacers, bar: c.bar,
    cockpit: c.cockpit?.id ?? null, cockpitCombo: c.cockpitCombo ?? undefined,
    saddle: { ...(c.saddle ? { point: c.saddle } : {}), tilt: c.saddleTilt,
      ...(c.saddleType ? { length: c.saddleType.length, width: c.saddleType.width, railToTop: c.saddleType.rail_to_top } : {}) },
  });
  return { c, cfg };
}

// ---------- 3D ----------
const partsOn = () => !!comps && state.showParts;
let ghostMats = null, ghostFor = null;

function drawParts({ group, P, row, model, mat, ghost }) {
  if (!partsOn()) return;
  const { cfg } = configOf(model, row);
  if (ghost) {
    cfg.show = { wheels: false, drivetrain: false, brakes: false, cockpit: true, saddle: true };
    if (ghostFor !== mat) { ghostFor = mat; ghostMats = Object.fromEntries(Object.keys(MATS).map((k) => [k, mat])); }
    addParts(group, P, row, cfg, ghostMats);
    return;
  }
  // with the rider shown, ui/rider.js draws the drivetrain itself (turning cranks) and sets state.riderDrive
  cfg.show = { wheels: state.wheels, brakes: state.wheels, drivetrain: !state.riderDrive, cockpit: true, saddle: true };
  const { points } = addParts(group, P, row, cfg, MATS);
  if (state.wheels) group.userData.groundY = points.groundY;
  group.userData.partPoints = points;
}

// Part materials follow CSS tokens (--part-*, see DESIGN.md) and are rebuilt with the color scheme.
export const MATS = {};
const TOKENS = { parts: '--part', carbon: '--part-carbon', metal: '--part-metal', chain: '--part-chain', tire: '--part-tire',
                 tape: '--part-tape', hood: '--part-hood', saddle: '--part-saddle' };

// ---------- Parts tab ----------
const mm = (x) => `${Math.round(x)} mm`;
const fmtMM = (x) => (Number.isInteger(x) ? `${x}` : x.toFixed(1));
const ringsName = (r) => r.join('/');
const setupName = (gs, rings, cas) => `${ringsName(gs.chainrings[rings])} + ${cas}`;

// Fill a <select> with [value, label] options (only rebuilt when the list changes) and select `value`;
// a value that isn't in the list (e.g. a 95 mm stem from the Fit tab) is added so it can be shown.
function fill(el, opts, value) {
  const v = String(value);
  if (!opts.some(([o]) => String(o) === v)) opts = [...opts, [value, String(value)]];
  const sig = JSON.stringify(opts);
  if (el.dataset.sig !== sig) {
    el.dataset.sig = sig;
    el.innerHTML = opts.map(([o, t]) => `<option value="${esc(o)}">${esc(t)}</option>`).join('');
  }
  el.value = v;
}
function fillGroupsets(el, value, extra = []) {
  const sig = 'gs' + extra.length;
  if (el.dataset.sig !== sig) {
    el.dataset.sig = sig;
    const brands = [...new Set(comps.groupsets.map((g) => g.brand))];
    el.innerHTML = extra.map(([v, t]) => `<option value="${v}">${t}</option>`).join('') + brands.map((b) => `<optgroup label="${esc(b)}">${
      comps.groupsets.filter((g) => g.brand === b).map((g) => `<option value="${g.id}">${esc(g.name)}</option>`).join('')}</optgroup>`).join('');
  }
  el.value = value;
}

function cmpChoice(c) {
  const s = state.setup.cmp ?? {};
  if (s.off) return null;
  const other = c.gs.brand === 'SRAM' ? 'shimano-ultegra-r8100' : 'sram-force-axs';
  const gs = groupset(s.groupset) ?? groupset(c.gs.kind === 'gravel' ? (c.gs.brand === 'SRAM' ? 'shimano-grx-2x-12' : 'sram-rival-xplr-axs') : other) ?? comps.groupsets[0];
  const rings = Number.isInteger(s.rings) && gs.chainrings[s.rings] ? s.rings : defaultRings(gs);
  const cassette = gs.cassettes.some((x) => x.name === s.cassette) ? s.cassette : defaultCassette(gs);
  return { gs, rings, cassette, cogs: gs.cassettes.find((x) => x.name === cassette).cogs, ringsT: gs.chainrings[rings] };
}

let gearView = 'speed';
try { gearView = localStorage.getItem('bikes.gearView') || 'speed'; } catch { /* no storage */ }

export function renderParts() {
  if (!comps || !state.model) return;
  const m = state.model, row = rowFor(m, state.size), s = state.setup;
  const { c, cfg } = configOf(m, row);
  $('#pt-show').checked = state.showParts;

  // drivetrain
  fillGroupsets($('#pt-gs'), c.gs.id);
  fill($('#pt-rings'), c.gs.chainrings.map((r, i) => [i, ringsName(r)]), c.rings);
  fill($('#pt-cas'), c.gs.cassettes.map((x) => [x.name, x.name]), c.cassette);
  const sizeCrank = configFor(comps, row, { groupset: c.gs.id }).crank;
  const crankOpts = [['size', `Size rule: ${fmtMM(sizeCrank)} mm`]];
  if (c.fitCrank != null) crankOpts.unshift(['fit', `From your fit: ${fmtMM(cfg.crank)} mm`]);
  for (const L of c.gs.crank_lengths) crankOpts.push([L, `${fmtMM(L)} mm`]);
  fill($('#pt-crank'), crankOpts, c.crankFrom === 'you' ? c.crank : c.crankFrom);
  $('#pt-crank-note').textContent = c.crankFrom === 'you'
    ? `${fmtMM(cfg.crank)} mm, your choice. The size rule gives ${fmtMM(sizeCrank)} mm for this frame${c.fitCrank != null ? `, your fit ${fmtMM(c.fitCrank)} mm` : ''}.`
    : c.crankFrom === 'fit'
      ? `${fmtMM(cfg.crank)} mm from your fit${cfg.crank !== c.fitCrank ? ` (${fmtMM(c.fitCrank)} mm, nearest length this groupset comes in)` : ''}. The size rule would give ${fmtMM(sizeCrank)} mm.`
      : `${fmtMM(cfg.crank)} mm from the size rule: what brands put on this size. The Fit tab can work one out from your legs.`;

  // wheels
  document.querySelectorAll('#pt-rim button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.v === c.rim));
  fill($('#pt-tire'), comps.wheels.tire_widths.map((w) => [w, `${w} mm`]), c.tire);
  fill($('#pt-depth'), comps.wheels.rim_depths.map((r) => [r.id, r.name]), c.rimDepth);

  // cockpit
  fill($('#pt-ck'), [['', 'Separate stem and bar'], ...comps.cockpits.map((k) => [k.id, k.name])], c.cockpit?.id ?? '');
  const integrated = !!c.cockpit;
  document.querySelectorAll('#sec-parts .ck-only').forEach((e) => (e.hidden = !integrated));
  document.querySelectorAll('#sec-parts .sb-only').forEach((e) => (e.hidden = integrated));
  if (integrated) {
    fill($('#pt-combo'), c.cockpit.combos.map((k, i) => [i, `${k.length} mm stem, ${k.width} mm bar`]), c.cockpitCombo);
  } else {
    fill($('#pt-stem'), [['auto', `Auto: ${c.stemAutoLength} mm`], ...comps.stems.lengths.map((L) => [L, `${L} mm`])], c.stemAuto ? 'auto' : c.stem.length);
    fill($('#pt-angle'), comps.stems.angles.map((a) => [a, `${a > 0 ? '+' : a < 0 ? '−' : ''}${Math.abs(a)}°`]), c.stem.angle);
    fill($('#pt-bw'), [['auto', `Auto: ${autoBar(row)} mm`], ...comps.bars.widths.map((w) => [w, `${w} mm`])], c.barAuto ? 'auto' : c.bar.width);
    fill($('#pt-br'), comps.bars.reaches.map((w) => [w, `${w} mm`]), c.bar.reach);
    fill($('#pt-bd'), comps.bars.drops.map((w) => [w, `${w} mm`]), c.bar.drop);
  }
  const spacerOpts = [];
  for (let x = 0; x <= 40; x += 5) spacerOpts.push([x, `${x} mm`]);
  fill($('#pt-spacers'), spacerOpts, c.spacers);
  $('#pt-ck-note').textContent = integrated
    ? `One-piece bar and stem: ${c.cockpit.reach} mm reach, ${c.cockpit.drop} mm drop, ${c.cockpit.angle}° stem.${c.cockpit.verify ? ' Sizes from memory of the maker\'s spec; check before buying.' : ''}`
    : '';

  // bar tilt (separate bars only: a one-piece cockpit turns with its stem)
  fill($('#pt-roll'), [-10, -8, -6, -4, -2, 0, 2, 4, 6, 8, 10].map((a) => [a, a === 0 ? 'Level (0°)' : `${a > 0 ? 'Up' : 'Down'} ${Math.abs(a)}°`]), c.bar.roll);

  // saddle: type, height, setback, tilt. Shown values are what's drawn (the Fit tab's, yours, or the default).
  const sp = configOf(m, row).cfg && partPoints(framePoints(row), row, cfg).saddle;
  const height = Math.round(Math.hypot(sp[0], sp[1])), setback = Math.round(-sp[0]);
  fill($('#pt-saddle'), (comps.saddles?.types ?? []).map((t) => [t.id, `${t.name}: ${t.length} × ${t.width} mm`]), c.saddleType?.id);
  for (const [id, v] of [['#pt-sh', height], ['#pt-sb', setback]]) { const el = $(id); if (document.activeElement !== el) el.value = v; }
  fill($('#pt-tilt'), (comps.saddles?.tilt ?? [0]).map((a) => [a, a === 0 ? 'Level (0°)' : `Nose ${a > 0 ? 'up' : 'down'} ${Math.abs(a)}°`]), c.saddleTilt);
  const fromFit = !!state.setup.fit && !state.setup.saddle?.own && state.setup.saddle?.height != null;
  $('#pt-saddle-note').textContent = `${c.saddleType ? c.saddleType.note + ' ' : ''}Height: bottom bracket centre to the saddle top where you sit, along the seat tube line. `
    + (state.setup.saddle?.height == null ? 'Not set yet: drawn at a default height. Type one, or use the Fit tab\'s Apply.'
      : fromFit ? 'From the Fit tab (Apply); change it here to try your own.' : 'Your own setting.')
    + (c.saddleTilt ? ' Tilt changes how the saddle carries you, not the joint angles (not modelled).' : '');

  // shoes and cleats
  fill($('#pt-cf'), (comps.cleats?.fore ?? [0]).map((v) => [v, v === 0 ? 'Ball over the axle (0)' : v > 0 ? `${v} mm back (ball ahead of the axle)` : `${-v} mm forward`]), c.cleat.fore);
  fill($('#pt-cw'), (comps.cleats?.stance ?? [0]).map((v) => [v, v === 0 ? 'Standard' : `${v} mm wider per foot`]), c.cleat.stance);
  $('#pt-cleat-note').textContent = state.body
    ? 'Moving the cleat back puts the axle under the midfoot: the ankle sits lower and further forward, so the knee extends a little more (the rider and the Fit tab\'s angles follow).'
    : 'Enter your measurements in the Fit tab to see what the cleat does to your knee angle on the rider.';

  renderReadout(m, row, c, cfg);
  renderGears(c, cfg);
}

// Toe overlap for a frame with the parts on it: from the rider's foot (fit.js, foot length from the body) when a
// body is set, else gears.js's mid-size shoe (toe 95 mm ahead of the spindle). The Fit tab shows this same number.
export function toeNow(m, row, cfg = configOf(m, row).cfg) {
  const P = framePoints(row);
  const R = partPoints(P, row, cfg).wheelRadius;
  return state.body ? fitToeOverlap(row, state.body, cfg.crank, R).overlap : G.toeOverlap(P, R, cfg.crank);
}

function renderReadout(m, row, c, cfg) {
  const P = framePoints(row);
  const pts = partPoints(P, row, cfg);
  const R = pts.wheelRadius;
  const trail = G.trailFor(row, R), toe = toeNow(m, row, cfg);
  const stock = m.wheel ? `${m.wheel.size} × ${m.wheel.tire_mm}` : 'stock';
  const vs = (now, chart) => (chart == null ? '' : Math.round(now - chart) === 0 ? `<span class="same">same as chart</span>` : `${signed(now - chart)} vs chart`);
  const rows = [
    ['BB height', mm(pts.bbHeight), vs(pts.bbHeight, row.bb_height), 'bb_height'],
    ['Trail', mm(trail), vs(trail, row.trail), 'trail'],
    ['Toe overlap', toe > 0 ? `${Math.round(toe)} mm` : 'none', toe > 0 ? 'see below' : `${Math.round(-toe)} mm clear`],
    ['Hoods, reach from BB', mm(pts.hoods[0]), '', null],
    ['Hoods, stack from BB', mm(pts.hoods[1]), '', null],
  ];
  rows.push(['Saddle height', mm(Math.hypot(pts.saddle[0], pts.saddle[1])), c.saddle ? '' : 'default, not set', null]);
  rows.push(['Saddle setback', mm(-pts.saddle[0]), 'sit point behind the BB', null]);
  rows.push(['Saddle nose behind BB', mm(-pts.saddleNose[0]), -pts.saddleNose[0] < 50 ? 'under 50 mm: UCI road events need a waiver' : '', null]);
  if (c.saddle) {
    rows.push(['Saddle to hoods, drop', mm(pts.saddle[1] - pts.hoods[1]), pts.saddle[1] < pts.hoods[1] ? 'hoods above the saddle' : 'saddle above the hoods', null]);
    rows.push(['Saddle to hoods, reach', mm(pts.hoods[0] - pts.saddle[0]), '', null]);
  }
  $('#pt-read').innerHTML = `<tbody>${rows.map(([n, v, d, k]) => `<tr${k ? ` data-k="${k}"` : ''}><th>${n}</th><td>${v}</td><td class="muted">${d}</td></tr>`).join('')}</tbody>`;
  $('#pt-warn').innerHTML = toe > 0
    ? `<div class="warn" role="note"><b>Toe overlap: about ${Math.round(toe)} mm.</b> With the crank forward, a mid-size shoe reaches past the
       back of the front tire, so your toe can touch it when you turn the bar sharply at walking speed. It never touches riding straight.
       Shorter cranks, a narrower tire or a 650b wheel reduce it.</div>` : '';
  $('#pt-read-note').innerHTML = `Chart values are for ${esc(stock)} mm tires; these are with ${c.rim} × ${c.tire} mm.
    Hoods: where your palms rest, from the BB center. ${c.saddle ? '' : 'Set a saddle height in the Fit tab to see the drop from saddle to hoods.'}
    ${state.body ? 'Toe overlap uses your foot length (Fit tab).' : 'Toe overlap assumes the toe 95 mm ahead of the pedal axle; enter your measurements in the Fit tab to use your own foot.'}`;
}

// ---------- gears ----------
const fmtGear = { speed: (g) => g.kmh.toFixed(1), inches: (g) => g.gearInches.toFixed(1), dev: (g) => g.development.toFixed(2) };
const gearUnit = { speed: (cad) => `km/h at ${cad} rpm`, inches: () => 'gear inches', dev: () => 'metres per pedal turn' };

function renderGears(c, cfg) {
  const cad = state.setup.cadence ?? 90;
  fill($('#pt-cad'), [70, 80, 90, 100, 110].map((x) => [x, `at ${x} rpm`]), cad);
  $('#pt-cad').disabled = gearView !== 'speed';
  document.querySelectorAll('#pt-gview button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.v === gearView));
  const circ = G.wheelCircumference(cfg.wheel.bsd, cfg.wheel.tire);
  const rings = [...cfg.rings].sort((a, b) => b - a), cogs = [...cfg.cogs].sort((a, b) => a - b);
  const table = G.gearTable(rings, cogs, circ, cad);
  // Near-duplicate gears worth knowing about: both gears usable (not cross-chained).
  const crossSet = new Set(table.filter((g) => g.cross).map((g) => `${g.ring}/${g.cog}`));
  const dupSet = new Set();
  for (const d of G.duplicates(rings, cogs)) {
    const a = d.a.join('/'), b = d.b.join('/');
    if (!crossSet.has(a) && !crossSet.has(b)) { dupSet.add(a); dupSet.add(b); }
  }
  const steps = G.cogSteps(cogs);
  const f = fmtGear[gearView];
  const body = cogs.map((cog, i) => `<tr><th>${cog}</th>${rings.map((ring) => {
    const g = table.find((x) => x.ring === ring && x.cog === cog);
    const dup = rings.length > 1 && !g.cross && dupSet.has(`${ring}/${cog}`);
    const tip = `${ring} × ${cog}: ${g.kmh.toFixed(1)} km/h at ${cad} rpm, ${g.gearInches.toFixed(1)} in, ${g.development.toFixed(2)} m${g.cross ? ', cross-chained' : ''}${dup ? ', nearly the same as a gear on the other ring' : ''}`;
    return `<td class="${g.cross ? 'cross' : ''}${dup ? ' dup' : ''}" title="${tip}">${dup ? '<i aria-hidden="true">≈</i>' : ''}${f(g)}</td>`;
  }).join('')}<td class="muted">${i ? `+${Math.round(steps[i - 1].pct)}%` : ''}</td></tr>`).join('');
  const sum = G.summarize({ rings, cogs, bsd: cfg.wheel.bsd, tire: cfg.wheel.tire, cadence: cad });
  $('#pt-gears').innerHTML = `<table class="gears"><thead><tr><th>Cog</th>${rings.map((r) => `<th>${r}</th>`).join('')}<th>Step</th></tr></thead>
    <tbody>${body}</tbody></table>
    <p class="note">${esc(gearUnit[gearView](cad))}, ${c.rim} × ${c.tire} mm wheel (${Math.round(circ)} mm around).
    Range ${Math.round(sum.rangePct)}%, ${sum.unique} different gears${rings.length > 1 ? `; <span class="cross-key">grey</span> = cross-chained
    (big ring with the biggest cogs, small ring with the smallest), ≈ = nearly the same gear as one on the other ring (within 2%)` : ''}.</p>`;
  renderLadder(c, cfg, circ, cad, rings, cogs);
}

function renderLadder(c, cfg, circ, cad, rings, cogs) {
  const b = cmpChoice(c);
  fillGroupsets($('#pt-cmp-gs'), b ? b.gs.id : '', [['', 'Nothing']]);
  $('#pt-cmp-rings').hidden = $('#pt-cmp-cas').hidden = !b;
  document.querySelectorAll('#sec-parts .cmp-only').forEach((e) => (e.hidden = !b));
  if (b) {
    fill($('#pt-cmp-rings'), b.gs.chainrings.map((r, i) => [i, ringsName(r)]), b.rings);
    fill($('#pt-cmp-cas'), b.gs.cassettes.map((x) => [x.name, x.name]), b.cassette);
  }
  const lanes = [{ name: `This bike: ${ringsName(rings)} + ${c.cassette}`, rings, cogs }];
  if (b) lanes.push({ name: `Compare: ${setupName(b.gs, b.rings, b.cassette)}`, rings: b.ringsT, cogs: b.cogs });
  for (const l of lanes) l.gears = G.gearTable(l.rings, l.cogs, circ, cad);
  const all = lanes.flatMap((l) => l.gears.map((g) => g.kmh));
  const lo = Math.floor(Math.min(...all) / 10) * 10, hi = Math.ceil(Math.max(...all) / 10) * 10;
  const W = 340, L = 22, Rm = 22, laneH = 54, top = 4;
  const x = (k) => L + ((k - lo) / (hi - lo)) * (W - L - Rm);
  const H = top + lanes.length * laneH + 34;
  let svg = '';
  for (let k = lo; k <= hi; k += 5) {
    const major = k % 10 === 0;
    svg += `<line class="gl${major ? ' major' : ''}" x1="${x(k)}" x2="${x(k)}" y1="${top + 18}" y2="${top + lanes.length * laneH}"/>`;
    if (major) svg += `<text class="ax" x="${x(k)}" y="${top + lanes.length * laneH + 13}" text-anchor="middle">${k}</text>`;
  }
  lanes.forEach((l, li) => {
    const y0 = top + li * laneH;
    svg += `<text class="lane" x="${L}" y="${y0 + 13}">${esc(l.name)}</text>`;
    const ty = y0 + 22, th = 22;
    const sorted = [...l.gears].sort((p, q) => p.kmh - q.kmh);
    for (const g of sorted) {
      const tip = `<b>${g.ring} × ${g.cog}</b><br>${g.kmh.toFixed(1)} km/h at ${cad} rpm, ${g.gearInches.toFixed(0)} in${g.cross ? '<br>cross-chained' : ''}`;
      svg += `<g class="tk${g.cross ? ' cross' : ''}" data-tip="${esc(tip)}"><rect class="hit" x="${x(g.kmh) - 4}" y="${ty - 2}" width="8" height="${th + 4}"/>`
        + `<rect class="mk" x="${x(g.kmh) - 1}" y="${ty}" width="2" height="${th}" rx="1"/></g>`;
    }
    const ends = [sorted[0], sorted.at(-1)];
    svg += `<text class="end" x="${x(ends[0].kmh) - 5}" y="${ty + 14}" text-anchor="end">${ends[0].kmh.toFixed(0)}</text>`;
    svg += `<text class="end" x="${x(ends[1].kmh) + 5}" y="${ty + 14}">${ends[1].kmh.toFixed(0)}</text>`;
  });
  svg += `<text class="axt" x="${W / 2}" y="${H - 3}" text-anchor="middle">Speed, km/h at ${cad} rpm →</text>`;
  let text = '';
  if (b) {
    const cmp = G.compareSetups({ rings, cogs, bsd: cfg.wheel.bsd, tire: cfg.wheel.tire, cadence: cad },
                                { rings: b.ringsT, cogs: b.cogs, bsd: cfg.wheel.bsd, tire: cfg.wheel.tire, cadence: cad });
    const pct = (p, more, less) => (Math.abs(p) < 0.5 ? 'the same' : `${Math.abs(Math.round(p))}% ${p > 0 ? more : less}`);
    text = `The compared setup's easiest gear is ${pct(cmp.lowestPct, 'harder', 'easier')} and its top gear ${pct(cmp.highestPct, 'bigger', 'smaller')};
      range ${Math.round(cmp.a.rangePct)}% here, ${Math.round(cmp.b.rangePct)}% there, ${cmp.a.unique} and ${cmp.b.unique} different gears.`;
  }
  $('#pt-ladder').innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Speed of every gear at ${cad} rpm${b ? ', both setups' : ''}">${svg}</svg>
    <p class="note">Each tick is one gear at ${cad} rpm on the same wheel; faint ticks are cross-chained. Point at a tick for its numbers.${text ? ' ' + text : ''}</p>`;
}

function showTip(e) {
  const t = e.target.closest?.('[data-tip]'), tip = $('#tip');
  if (!t) { tip.hidden = true; return; }
  tip.innerHTML = t.dataset.tip;
  tip.hidden = false;
  const r = t.getBoundingClientRect(), tw = tip.offsetWidth, th = tip.offsetHeight;
  tip.style.left = `${Math.max(8, Math.min(innerWidth - tw - 8, r.left + r.width / 2 - tw / 2))}px`;
  tip.style.top = `${r.top - th - 8 < 8 ? r.bottom + 8 : r.top - th - 8}px`;
}

// ---------- URL ----------
// Short keys, written only when not the default: gs, ch (rings index), cs (cassette), cr (crank pick), wh (rim), tw,
// rd (rim depth), ck + cc (cockpit + combo), sl/sa (stem length/angle), sp (spacers), bw/br/bd (bar), cad,
// cmp (groupset~rings~cassette, or "-" for nothing), pt=0 (parts hidden).
const OWNED = ['groupset', 'rings', 'cassette', 'crankPick', 'rim', 'tire', 'rimDepth', 'cockpit', 'cockpitCombo', 'stem', 'spacers', 'bar', 'cmp', 'cadence', 'saddle', 'cleat'];
const SIMPLE = { gs: 'groupset', ch: 'rings', cs: 'cassette', wh: 'rim', tw: 'tire', rd: 'rimDepth', ck: 'cockpit', cc: 'cockpitCombo', sp: 'spacers', cad: 'cadence' };
const NUM = new Set(['rings', 'tire', 'cockpitCombo', 'spacers', 'cadence']);
const num = (v) => (v == null || v === '' || !Number.isFinite(+v) ? null : +v);

const urlPart = {
  events: ['setup'],
  encode(p) {
    const s = state.setup;
    for (const [k, key] of Object.entries(SIMPLE)) if (s[key] != null) p.set(k, s[key]);
    if (s.crankPick != null) p.set('cr', s.crankPick);
    if (s.stem?.length != null) p.set('sl', s.stem.length);
    if (s.stem?.angle != null) p.set('sa', s.stem.angle);
    if (s.bar?.width != null) p.set('bw', s.bar.width);
    if (s.bar?.reach != null) p.set('br', s.bar.reach);
    if (s.bar?.drop != null) p.set('bd', s.bar.drop);
    if (s.bar?.roll) p.set('bro', s.bar.roll);
    const sd = Array.isArray(s.saddle) ? null : s.saddle;
    if (sd?.own && sd.height != null) p.set('sh', `${sd.height}~${sd.setback ?? ''}`);
    if (sd?.tilt) p.set('st', sd.tilt);
    if (sd?.type) p.set('sy', sd.type);
    if (s.cleat?.fore) p.set('cf', s.cleat.fore);
    if (s.cleat?.stance) p.set('cw', s.cleat.stance);
    if (s.cmp?.off) p.set('cmp', '-');
    else if (s.cmp?.groupset) p.set('cmp', [s.cmp.groupset, s.cmp.rings ?? '', s.cmp.cassette ?? ''].join('~').replace(/~+$/, ''));
    if (!state.showParts) p.set('pt', '0');
  },
  // null when the hash has none of these keys (keep what this browser remembers), else the full set of choices.
  decode(p) {
    const keys = [...Object.keys(SIMPLE), 'cr', 'sl', 'sa', 'bw', 'br', 'bd', 'cmp', 'pt'];
    if (!keys.some((k) => p.has(k))) return null;
    const out = Object.fromEntries(OWNED.map((k) => [k, null]));
    for (const [k, key] of Object.entries(SIMPLE)) if (p.has(k)) out[key] = NUM.has(key) ? num(p.get(k)) : p.get(k);
    if (p.has('cr')) out.crankPick = p.get('cr') === 'size' ? 'size' : num(p.get('cr'));
    if (p.has('sl') || p.has('sa')) out.stem = { length: num(p.get('sl')), angle: num(p.get('sa')) };
    if (p.has('bw') || p.has('br') || p.has('bd') || p.has('bro')) out.bar = { width: num(p.get('bw')), reach: num(p.get('br')), drop: num(p.get('bd')), roll: num(p.get('bro')) };
    if (p.has('sh') || p.has('st') || p.has('sy')) {
      const [h, sb] = (p.get('sh') || '').split('~');
      out.saddle = { ...(p.has('sh') ? { height: num(h), setback: num(sb), own: true } : {}), tilt: num(p.get('st')), type: p.get('sy') || null };
    }
    if (p.has('cf') || p.has('cw')) out.cleat = { fore: num(p.get('cf')), stance: num(p.get('cw')) };
    if (p.get('cmp') === '-') out.cmp = { off: true };
    else if (p.has('cmp')) { const [g, r, cs] = p.get('cmp').split('~'); out.cmp = { groupset: g, rings: num(r), cassette: cs || null }; }
    return { setup: out, showParts: p.get('pt') !== '0' };
  },
  apply(v) {
    if (!v) return;
    state.showParts = v.showParts;
    setSetup(v.setup);
  },
};

// ---------- wiring ----------
export function initParts() {
  const mem = recall();
  if (mem.setup) state.setup = { ...mem.setup, ...state.setup };
  if (mem.showParts === false) state.showParts = false;
  addMaterials((mats, css) => {
    const colors = Object.fromEntries(Object.entries(TOKENS).map(([k, t]) => [k, css(t)]));
    Object.assign(MATS, partMaterials(colors));
  });
  addBikePart(drawParts, { replaces: (o) => (!partsOn() ? [] : !o.ghost && o.wheels !== false ? ['wheels', 'post'] : ['post']) });
  addUrlPart(urlPart);

  const sec = $('#sec-parts') ?? document.querySelector('section[data-tab="parts"]');
  const row = () => rowFor(state.model, state.size);
  const cur = () => choices(state.model, row());
  const handlers = {
    'pt-gs': (v) => setSetup({ groupset: v, rings: null, cassette: null, crankPick: typeof state.setup.crankPick === 'number' ? null : state.setup.crankPick }),
    'pt-rings': (v) => setSetup({ rings: +v }),
    'pt-cas': (v) => setSetup({ cassette: v }),
    'pt-crank': (v) => setSetup({ crankPick: v === 'fit' ? null : v === 'size' ? (cur().fitCrank != null ? 'size' : null) : +v }),
    'pt-tire': (v) => setSetup({ tire: +v }),
    'pt-depth': (v) => setSetup({ rimDepth: v }),
    'pt-ck': (v) => setSetup({ cockpit: v || null, cockpitCombo: null }),
    'pt-combo': (v) => setSetup({ cockpitCombo: +v }),
    'pt-stem': (v) => setSetup({ stem: { ...state.setup.stem, length: v === 'auto' ? null : +v } }),
    'pt-angle': (v) => setSetup({ stem: { ...state.setup.stem, angle: +v } }),
    'pt-spacers': (v) => setSetup({ spacers: +v }),
    'pt-bw': (v) => setSetup({ bar: { ...state.setup.bar, width: v === 'auto' ? null : +v } }),
    'pt-br': (v) => setSetup({ bar: { ...state.setup.bar, reach: +v } }),
    'pt-bd': (v) => setSetup({ bar: { ...state.setup.bar, drop: +v } }),
    'pt-roll': (v) => setSetup({ bar: { ...state.setup.bar, roll: +v || null } }),
    'pt-saddle': (v) => setSetup({ saddle: { ...saddleNow(), type: v } }),
    'pt-tilt': (v) => setSetup({ saddle: { ...saddleNow(), tilt: +v || null } }),
    'pt-sh': (v) => { const x = Math.round(+v); if (x >= 450 && x <= 1000) setSetup({ saddle: ownSaddle({ height: x }) }); },
    'pt-sb': (v) => { const x = Math.round(+v); if (Number.isFinite(x) && x >= -60 && x <= 200) setSetup({ saddle: ownSaddle({ setback: x }) }); },
    'pt-cf': (v) => setSetup({ cleat: { ...(state.setup.cleat || {}), fore: +v || null } }),
    'pt-cw': (v) => setSetup({ cleat: { ...(state.setup.cleat || {}), stance: +v || null } }),
    'pt-cad': (v) => setSetup({ cadence: +v }),
    'pt-cmp-gs': (v) => setSetup({ cmp: v ? { groupset: v } : { off: true } }),
    'pt-cmp-rings': (v) => setSetup({ cmp: { ...cmpRaw(), rings: +v } }),
    'pt-cmp-cas': (v) => setSetup({ cmp: { ...cmpRaw(), cassette: v } }),
  };
  // The saddle as stored (an old [x, y] point becomes {}), and a change of height or setback: from then on it's yours
  // (own: true), with the other of the two taken from what's drawn so the saddle doesn't jump.
  const saddleNow = () => (Array.isArray(state.setup.saddle) ? {} : { ...(state.setup.saddle || {}) });
  const ownSaddle = (patch) => {
    const r = row(), sp = partPoints(framePoints(r), r, configOf(state.model, r).cfg).saddle;
    const drawn = { height: Math.round(Math.hypot(sp[0], sp[1])), setback: Math.round(-sp[0]) };
    const { point: _p, ...rest } = saddleNow();
    return { ...rest, height: rest.height ?? drawn.height, setback: rest.setback ?? drawn.setback, ...patch, own: true };
  };
  // The compare setup as stored, with the shown defaults filled in (so changing the rings keeps the shown groupset).
  const cmpRaw = () => { const b = cmpChoice(cur()); return b ? { groupset: b.gs.id, rings: b.rings, cassette: b.cassette } : {}; };
  sec.addEventListener('change', (e) => {
    const h = handlers[e.target.id];
    if (h) h(e.target.value);
    else if (e.target.id === 'pt-show') {
      state.showParts = e.target.checked;
      remember({ showParts: state.showParts });
      emit('setup', ['showParts']);
    }
  });
  $('#pt-rim').addEventListener('click', (e) => { const b = e.target.closest('button[data-v]'); if (b) setSetup({ rim: b.dataset.v }); });
  $('#pt-gview').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-v]');
    if (!b) return;
    gearView = b.dataset.v;
    try { localStorage.setItem('bikes.gearView', gearView); } catch { /* no storage */ }
    renderParts();
  });
  $('#pt-ladder').addEventListener('pointerover', showTip);
  $('#pt-ladder').addEventListener('pointerleave', () => ($('#tip').hidden = true));
  $('#pt-reset').onclick = () => setSetup(Object.fromEntries(OWNED.map((k) => [k, null])));
  on('setup', () => { redraw(); renderParts(); });

  // For tests: the resolved choices, the parts' points on the bike, and rebuild timing.
  window.__parts = {
    get comps() { return comps; },
    setSetup,
    choices: () => cur(),
    config: () => configOf(state.model, row()).cfg,
    points: () => stage.current?.userData.partPoints ?? null,
    stats(n = 20) {
      const t0 = performance.now();
      for (let i = 0; i < n; i++) redraw();
      const ms = (performance.now() - t0) / n;
      let meshes = 0;
      stage.current.traverse((o) => { if (o.isMesh) meshes++; });
      return { rebuildMs: +ms.toFixed(2), meshes };
    },
    // Where the drivetrain ended up on the current bike: world z of chainrings and rotors, whether the bike is
    // mirrored (det < 0), and whether the chainrings are nearer the camera than the BB (true in the side view).
    driveSide() {
      const g = stage.current, out = { rings: [], rotors: [], tori: 0 };
      g.updateMatrixWorld(true);
      g.traverse((o) => {
        if (o.userData.part === 'chainring') out.rings.push(o.getWorldPosition(new THREE.Vector3()));
        if (o.userData.part === 'rotor') out.rotors.push(o.getWorldPosition(new THREE.Vector3()).z);
        if (o.geometry?.type === 'TorusGeometry') out.tori++;   // the frame builder's own tires
      });
      const bb = g.localToWorld(new THREE.Vector3()).project(camera).z;
      out.ringsNearer = out.rings.length > 0 && out.rings.every((p) => p.clone().project(camera).z < bb);
      out.rings = out.rings.map((p) => p.z);
      out.det = g.matrixWorld.determinant();
      return out;
    },
    // ms per addParts() call for each part group alone (what a size morph pays per frame).
    profile(n = 30) {
      const r = row(), P = framePoints(r), cfg = configOf(state.model, r).cfg, out = {};
      for (const k of ['wheels', 'drivetrain', 'brakes', 'cockpit', 'saddle']) {
        const show = { wheels: false, drivetrain: false, brakes: false, cockpit: false, saddle: false, [k]: true };
        const t0 = performance.now();
        for (let i = 0; i < n; i++) addParts(new THREE.Group(), P, r, { ...cfg, show }, MATS);
        out[k] = +((performance.now() - t0) / n).toFixed(2);
      }
      return out;
    },
  };
}
