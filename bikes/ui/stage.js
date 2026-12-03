// What is on the 3D stage: the current bike (orange), the compare ghost (blue), the dimension lines, and the smooth
// animation between two geometry rows when the size or model changes.
import { lerpRow } from '../frame.js';
import { scene, mats, grid, dispose, onFrame } from './scene.js';
import { buildBike } from './bike.js';
import { buildDims, setDims, setHot } from './dims.js';
import { state } from './state.js';
import { rowFor } from './data.js';

let current = null, ghost = null, dims = null;
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
export const stage = { current: null, ghost: null, P: null };  // read-only view for other modules

export function draw(row) {
  dispose(current); dispose(dims);
  const built = buildBike(row, { model: state.model, mat: mats.frame, wheels: state.wheels });
  current = built.group;
  scene.add(current);
  grid.position.y = current.userData.groundY ?? built.P.groundY;  // parts with other wheels move the ground
  if (state.dims) {
    dims = buildDims(row, built.P);
    scene.add(dims);
  } else dims = null;
  setDims(dims);
  setHot(state.hot, true);  // re-apply the highlight on the new labels
  state.shown = row;
  stage.current = current; stage.P = built.P;
}

export function drawGhost() {
  dispose(ghost); ghost = null;
  const c = state.compare;
  if (c && !(c.model === state.model && c.size === state.size)) {
    ghost = buildBike(rowFor(c.model, c.size), { model: c.model, mat: mats.ghost, wheels: state.wheels, ghost: true }).group;
    ghost.renderOrder = 1;
    scene.add(ghost);
  }
  stage.ghost = ghost;
}

// Show the current state.model/state.size, animating from what is on screen.
export function show(animate = true) {
  const target = rowFor(state.model, state.size);
  if (animate && state.shown && !reduceMotion.matches) state.anim = { from: state.shown, to: target, t0: performance.now(), ms: 650 };
  else { state.anim = null; draw(target); }
  drawGhost();
}

export function redraw() { if (state.shown) draw(state.shown); drawGhost(); }

onFrame((now) => {
  if (!state.anim) return;
  const { from, to, t0, ms } = state.anim;
  const f = Math.min(1, (now - t0) / ms);
  draw(lerpRow(from, to, 0.5 - Math.cos(Math.PI * f) / 2));
  if (f >= 1) state.anim = null;
});
