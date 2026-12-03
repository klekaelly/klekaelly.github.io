// Bike frames viewer: entry point. Wires the modules together and owns the setters that change what is shown.
//
// Module map (static/):
//   frame.js        geometry row → exact 2D side-view points (BB at origin). Pure math, mirrored in tools/build_geometry.py.
//   ui/data.js      loads geometry.json; ROWS/EXPLAIN text, formatting, derived-field checks, nearest size, all frames.
//   ui/state.js     the app state object, on()/emit() event bus, remember()/recall() (localStorage).
//   ui/scene.js     three.js renderer, camera, controls, lights, grid, materials (CSS tokens), camera views, loop.
//   ui/bike.js      buildBike(row, opts) → { group, P }. addBikePart(fn) is the seam for rider/cockpit/drivetrain.
//   ui/dims.js      dimension lines drawn on the bike + setHot() highlighting.
//   ui/stage.js     current bike, ghost, dims on stage; size/model animation.
//   ui/tabs.js      panel tabs built from <section class="tab">; addTab() for wave-2 tabs (Fit, Parts).
//   ui/panel.js     panel header (model, sizes), the compare bar over the 3D view, and the Frame tab.
//   ui/picker.js    model picker dialog (search, category chips, grouped list), shared category filter.
//   ui/compare.js   the Compare tab: ghost = any model + size, side-by-side table with differences.
//   ui/map.js       the Map tab: stack/reach scatter of every frame (SVG) and the "near this one" list; Enlarge.
//   ui/sideview.js  side-view drawing of the frames next to the enlarged map, with a head tube close-up.
//   ui/parts.js     the Parts tab (groupset, wheels, cockpit, readouts, gear chart) and the 3D parts on the bike.
//   ui/fit.js       the Fit tab: body form, best frames (worker: ui/fit-worker.js), this frame's fit + sketch
//                   (ui/fit-diagram.js), strain, apply-to-bike (state.setup), the map's fit overlay.
//   ui/url.js       shareable URL hash (model, size, compare, view, tab, near radius) and back/forward.
//   ui/style.css    all styles; tokens at the top (see DESIGN.md).
//   app.js          this file: setters (setModel, setSize, setCompare, setView, setTab), keyboard, startup.
// Everything that changes state goes through a setter here, which then emits 'change' (see ui/state.js).
import { state, emit, on, remember, recall, setBody } from './ui/state.js';
import { load, db, defaultSize, modelById, nearestSize } from './ui/data.js';
import { start, setCamera, labels, makeMaterials } from './ui/scene.js';
import { show, redraw } from './ui/stage.js';
import { setHot } from './ui/dims.js';
import { renderHeader, renderFrame } from './ui/panel.js';
import { initTabs, showTab } from './ui/tabs.js';
import { initPicker, openPicker, pickerOpen } from './ui/picker.js';
import { initCompare, renderCompare, closestTo } from './ui/compare.js';
import { initMap, renderMap } from './ui/map.js';
import { initUrl, decode, apply, urlReady } from './ui/url.js';
import { loadComponents, initParts, renderParts } from './ui/parts.js';
import { initFit, renderFit } from './ui/fit.js';
import { initRider } from './ui/rider.js';

const $ = (s) => document.querySelector(s);

// ---------- setters ----------
// size: an index, or omitted to take the size closest to what is shown now (same stack and reach, roughly).
export function setModel(m, size, animate = true) {
  if (size == null) {
    size = state.model ? nearestSize(m, state.model.geometry.stack[state.size], state.model.geometry.reach[state.size])
                       : defaultSize(m);
  }
  stopPlay();
  state.model = m;
  state.size = Math.max(0, Math.min(size, m.sizes.length - 1));
  show(animate);
  remember({ model: m.id, size: m.sizes[state.size] });
  emit('change', 'model');
}
export function setSize(i, animate = true) {
  state.size = i;
  show(animate);
  remember({ model: state.model.id, size: state.model.sizes[i] });
  emit('change', 'size');
}
export function setCompare(c) {
  // two bikes on top of each other read best from the side: switch there when a comparison starts from 3/4
  const starting = c && !state.compare && state.view === 'three';
  state.compare = c;
  redraw();
  emit('change', 'compare');
  if (starting) setView('side');  // after the compare's history entry, so Back undoes both
}
export function setView(name) {
  state.view = name;
  setCamera(name);
  document.querySelectorAll('[data-view]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.view === name));
  emit('change', 'view');
}
export function setTab(id) {
  state.tab = showTab(id);
  remember({ tab: state.tab });
  emit('change', 'tab');
}

function stopPlay() {
  if (state.playing) { clearInterval(state.playing); state.playing = null; }
}
function togglePlay() {
  const n = state.model.sizes.length;
  if (state.playing) stopPlay();
  else {
    state.playing = setInterval(() => setSize((state.size + 1) % n), 1500);
    setSize((state.size + 1) % n);
  }
  renderFrame();
}

function swapCompare() {
  const c = state.compare;
  if (!c) return;
  const was = { model: state.model, size: state.size };
  state.compare = was;
  setModel(c.model, c.size);
}

const headerHandlers = {
  size: (i) => setSize(i), clear: () => setCompare(null), swap: swapCompare,
  pick: () => openPicker({ purpose: 'compare', onPick: (m) => setCompare({ model: m, size: closestTo(m) }) }),
  map: () => setTab('map'),
};
function render(why) {
  if (!state.model) return;
  renderHeader(headerHandlers);
  renderFrame();
  renderCompare();
  if (state.tab === 'map') renderMap();  // hidden tabs render when shown (setTab emits 'change' -> here)
  renderParts();
  renderFit(why);
}

function wire() {
  initTabs(setTab);
  initPicker();
  initCompare(setCompare);
  initParts();
  initRider();
  initMap({
    load: (m, i) => (m === state.model ? setSize(i) : setModel(m, i)),
    compare: (m, i) => setCompare(state.compare?.model === m && state.compare.size === i ? null : { model: m, size: i }),
  });
  initFit({ load: (m, i) => (m === state.model ? setSize(i) : setModel(m, i)), tab: (id) => setTab(id) });
  $('#pick').onclick = () => openPicker({ purpose: 'show', onPick: (m) => setModel(m) });
  $('#play').onclick = togglePlay;
  $('#wheels').onchange = (e) => { state.wheels = e.target.checked; redraw(); };
  $('#dims').onchange = (e) => { state.dims = e.target.checked; redraw(); };
  // Point at (or tap) a table row or a label on the bike to highlight that measurement.
  const hover = (e) => setHot(e.target.closest('[data-k]')?.dataset.k ?? null);
  for (const el of document.querySelectorAll('section.tab')) {
    el.addEventListener('mouseover', hover); el.addEventListener('click', hover);
    el.addEventListener('mouseleave', () => setHot(null));
  }
  labels.domElement.addEventListener('mouseover', hover); labels.domElement.addEventListener('click', hover);
  $('#all-sizes').addEventListener('click', (e) => { const b = e.target.closest('[data-size]'); if (b) setSize(+b.dataset.size); });
  labels.domElement.addEventListener('mouseout', () => setHot(null));
  document.querySelectorAll('[data-view]').forEach((b) => (b.onclick = () => setView(b.dataset.view)));
  addEventListener('keydown', (e) => {
    if (pickerOpen() || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.target.matches?.('input, select, textarea, [role=tab]')) return;
    const n = state.model.sizes.length;
    if (e.key === 'ArrowRight') setSize(Math.min(state.size + 1, n - 1));
    else if (e.key === 'ArrowLeft') setSize(Math.max(state.size - 1, 0));
    else if (e.key === ' ' && !e.target.matches?.('button')) togglePlay();
    else if (e.key === 'm' || e.key === '/') $('#pick').click();
    else return;
    e.preventDefault();
  });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { makeMaterials(); redraw(); });
  on('change', render);
}

async function main() {
  await Promise.all([load(), loadComponents()]);
  start();
  wire();
  // A link (#m=…) wins; otherwise the last model, size and tab this browser looked at.
  initUrl({ setModel, setSize, setCompare, setView, setTab, setBody });
  const fromUrl = decode();
  if (!fromUrl.model || !apply(fromUrl, false)) {
    const mem = recall();
    const m = modelById(mem.model) ?? db.models.find((x) => x.id === 'canyon-ultimate-cf-slx') ?? db.models[0];
    const i = m.sizes.indexOf(mem.size);
    setModel(m, i >= 0 ? i : defaultSize(m), false);
    setTab(mem.tab ?? 'frame');
  }
  if (!fromUrl.model || fromUrl.view === 'three') setView(state.view);
  urlReady();
  window.__bikes = { state, db, setModel, setSize, setCompare, setView, setTab, setBody, view: setView };  // for tests
}
main();
