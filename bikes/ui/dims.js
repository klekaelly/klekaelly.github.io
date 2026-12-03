// Dimension lines: every chart measurement drawn on the bike between the two points it is measured from and to.
// Objects carry userData.keys (which table rows they belong to) so setHot(k) can highlight one measurement.
import * as THREE from 'three';
import { CSS2DObject } from '../vendor/CSS2DRenderer.js';
import { mats } from './scene.js';
import { v, along } from './bike.js';
import { state } from './state.js';
import { NAME, EXPLAIN, DEFAULT_EXPLAIN, rowFor } from './data.js';
import { framePoints } from '../frame.js';

const rad = (d) => (d * Math.PI) / 180;
let dims = null;   // the group currently on stage

function dimMaterial(kind, keys) {
  const st = !state.hot ? 'n' : keys.includes(state.hot) ? 'hot' : 'faint';
  return mats.dims[kind][st];
}

// The numbers each label shows, from a geometry row and its frame points (also used for the compared frame).
function values(g, P) {
  const hta = rad(g.head_tube_angle);
  const groundX = g.reach + Math.cos(hta) * ((g.stack - P.groundY) / Math.sin(hta));
  return {
    stack: g.stack, reach: g.reach, top_tube_horiz: g.top_tube_horiz, head_tube: g.head_tube, seat_tube: g.seat_tube,
    chainstay: g.chainstay, front_center: P.frontCenter, wheelbase: P.wheelbase, bb_drop: g.bb_drop,
    bb_height: g.bb_height, fork_rake: g.fork_rake, trail: groundX - P.frontAxle[0],
    head_tube_angle: g.head_tube_angle, seat_tube_angle: g.seat_tube_angle,
  };
}

export function buildDims(g, P) {
  const group = new THREE.Group();
  // While comparing, each label also shows the blue frame's number.
  const c = state.compare;
  const other = c && !(c.model === state.model && c.size === state.size)
    ? (() => { const row = rowFor(c.model, c.size); return values(row, framePoints(row)); })() : null;
  const add = (obj, keys, kind) => {
    obj.userData = { keys, kind };
    obj.renderOrder = 10;
    obj.material = dimMaterial(kind, keys);
    group.add(obj);
    return obj;
  };
  const seg = (keys, pts, dashed) => {
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts.map((p) => v(p))));
    if (dashed) line.computeLineDistances();
    add(line, keys, dashed ? 'dash' : 'line');
  };
  const dot = (keys, p) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(7, 10, 8));
    m.position.copy(v(p));
    add(m, keys, 'dot');
  };
  const label = (keys, text, p) => {
    const el = document.createElement('div');
    el.className = 'dim-label';
    el.textContent = text;
    const o = other?.[keys[0]];
    if (o != null) {
      const ang = keys[0].endsWith('angle');
      const vs = document.createElement('span');
      vs.className = 'vs';
      vs.textContent = ang ? `${o.toFixed(1)}°` : String(Math.round(o));
      el.append(vs);
    }
    el.dataset.k = keys[0];
    const obj = new CSS2DObject(el);
    obj.position.copy(v(p));
    obj.userData = { keys, kind: 'label' };
    group.add(obj);
  };
  // A dimension from a to b, pushed sideways by `off` mm (positive = left of a→b), with witness lines.
  const dim = (k, a, b, off, text) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1;
    const n = [-dy / len, dx / len];
    const a2 = [a[0] + n[0] * off, a[1] + n[1] * off], b2 = [b[0] + n[0] * off, b[1] + n[1] * off];
    if (off) { seg([k], [a, a2], true); seg([k], [b, b2], true); }
    seg([k], [a2, b2]);
    dot([k], a2); dot([k], b2);
    label([k], text, along(a2, b2, 0.5));
  };
  const arc = (k, c, r, from, to, text) => {
    const pts = [];
    for (let i = 0; i <= 24; i++) {
      const t = rad(from + ((to - from) * i) / 24);
      pts.push([c[0] + r * Math.cos(t), c[1] + r * Math.sin(t)]);
    }
    seg([k], pts);
    const mid = rad((from + to) / 2);
    label([k], text, [c[0] + (r + 55) * Math.cos(mid), c[1] + (r + 55) * Math.sin(mid)]);
  };
  const mm = (x) => Math.round(x);
  const hta = rad(g.head_tube_angle), sta = rad(g.seat_tube_angle);
  const groundX = g.reach + Math.cos(hta) * ((g.stack - P.groundY) / Math.sin(hta)); // steering axis meets the ground
  const contact = [P.frontAxle[0], P.groundY];
  const ttBack = [-g.stack / Math.tan(sta), g.stack];   // seat tube line at head-tube-top height
  const fwd = [Math.sin(hta), Math.cos(hta)];

  dim('stack', P.bb, [0, g.stack], 0, `Stack ${mm(g.stack)}`);
  dim('reach', [0, g.stack], P.htTop, 0, `Reach ${mm(g.reach)}`);
  if (ttBack[1] > P.stTop[1]) seg(['top_tube_horiz'], [P.stTop, ttBack], true);  // seat tube extended
  dim('top_tube_horiz', ttBack, P.htTop, 75, `Top tube ${mm(g.top_tube_horiz)}`);
  dim('head_tube', P.htTop, P.htBot, 60, `Head tube ${mm(g.head_tube)}`);
  dim('seat_tube', P.bb, P.stTop, 55, `Seat tube ${mm(g.seat_tube)}`);
  dim('chainstay', P.bb, P.rearAxle, 50, `Chainstay ${mm(g.chainstay)}`);
  dim('front_center', P.bb, P.frontAxle, 0, `Front center ${mm(P.frontCenter)}`);
  dim('wheelbase', P.rearAxle, P.frontAxle, -(P.rearAxle[1] - P.groundY + 90), `Wheelbase ${mm(P.wheelbase)}`);
  seg(['bb_drop'], [P.rearAxle, P.frontAxle], true);    // axle line
  dim('bb_drop', [0, P.rearAxle[1]], P.bb, 70, `BB drop ${mm(g.bb_drop)}`);
  dim('bb_height', [0, P.groundY], P.bb, 0, `BB height ${mm(g.bb_height)}`);
  seg(['fork_rake', 'trail', 'head_tube_angle'], [P.htBot, [groundX, P.groundY]], true);  // steering axis
  dim('fork_rake', [P.frontAxle[0] - fwd[0] * g.fork_rake, P.frontAxle[1] - fwd[1] * g.fork_rake], P.frontAxle, 0,
      `Rake ${mm(g.fork_rake)}`);
  seg(['trail'], [P.frontAxle, contact], true);
  dim('trail', contact, [groundX, P.groundY], -40, `Trail ${mm(groundX - contact[0])}`);
  arc('head_tube_angle', [groundX, P.groundY], 150, 180 - g.head_tube_angle, 180, `HTA ${g.head_tube_angle.toFixed(1)}°`);
  seg(['seat_tube_angle'], [P.bb, [-190, 0]], true);
  arc('seat_tube_angle', P.bb, 140, 180 - g.seat_tube_angle, 180, `STA ${g.seat_tube_angle.toFixed(1)}°`);
  return group;
}

export function setDims(group) { dims = group; }

// Highlight one measurement (or none) without rebuilding anything.
export function setHot(k, force = false) {
  if (state.hot === k && !force) return;
  state.hot = k;
  dims?.traverse((o) => {
    if (!o.userData.kind) return;
    if (o.userData.kind === 'label') {
      const on = o.userData.keys.includes(k);
      o.element.classList.toggle('hot', on);
      o.element.classList.toggle('faint', !!k && !on);
    } else o.material = dimMaterial(o.userData.kind, o.userData.keys);
  });
  document.querySelectorAll('tr[data-k]').forEach((tr) => tr.classList.toggle('hot', tr.dataset.k === k));
  const ex = document.querySelector('#explain');
  if (ex) ex.textContent = k ? `${NAME[k]}: ${EXPLAIN[k]}` : DEFAULT_EXPLAIN;
}
