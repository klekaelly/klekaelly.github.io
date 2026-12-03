// The rider on the current bike (static/rider3d.js): shown from the Fit tab's "Show the rider" toggle once a body
// is set. Never on the ghost.
//
// What it sits on: the parts drawn on the bike. The setup is state.setup (what the rider applied or picked in the
// Parts tab); anything not chosen there is filled with the fit's suggestion for this frame (stem, spacers, saddle,
// crank) through parts.js setSetupHook, so the hands land on the drawn hoods. The strain the Fit tab lists while
// the rider is shown (drawnStrain) is computed for exactly that setup, so the colours match the list.
//
// Your scan as the rider (state.riderLook 'scan', the default when a body scan exists, ui/scan.js emits it): the
// mannequin is still built (its joints, angle arcs and strain glow) but its meshes are hidden, and the scan's points
// are posed on its skeleton every frame (static/scanrider.js, ~2-4 ms for ~50k points).
//
// Per frame: riderPose + updateRider (~0.1 ms) and, when the crank moved, a drivetrain-only parts3d rebuild
// (~1.5 ms; the bike itself leaves its drivetrain out while state.riderDrive). The rider is hidden during the size
// morph and rebuilt when it ends, and whenever the model, size, body, style or setup changes.
import * as THREE from 'three';
import { state, on, remember, recall, emit } from './state.js';
import { scene, host, onFrame, addMaterials, css, setTall, setCamera } from './scene.js';
import { stage, redraw } from './stage.js';
import { rowFor } from './data.js';
import { fitBike, fitAngles, strain as strainOf, riderPose } from '../fit.js';
import { addParts, partPoints } from '../parts3d.js';
import { framePoints } from '../frame.js';
import { configOf, comps, setSetupHook, MATS } from './parts.js';
import { buildRider, updateRider, setAnnotations, setRiderColors, disposeRider, alignRider, toPartsCrank, riderColors, riderJoints } from '../rider3d.js';
import { prepareScanRider, poseScanRider } from '../scanrider.js';

const RPM = 80;
let R = null;        // { group, key, row, setup, strain, drive, driveAngle, bike }
let playing = false, lastT = 0, ctl = null;
let scanDoc = null, rig = null, rigOf = null;   // the body scan (ui/scan.js), its rig and what it was built from
let noteClosed = null;                          // the rig whose note was closed

export const riderOn = () => !!(state.showRider && state.body && comps);

// ---------- the setup drawn ----------
const sugg = new Map();
function barParts() {
  const b = state.setup.bar || {}, p = {};
  if (b.reach != null) p.bar_reach = b.reach;
  if (b.drop != null) p.bar_drop = b.drop;
  if (b.width != null) p.bar_width = b.width;
  return Object.keys(p).length ? p : null;
}
function suggestion(model, i) {
  const key = JSON.stringify([model.id, i, state.body, state.style, state.setup.bar ?? null]);
  if (!sugg.has(key)) {
    if (sugg.size > 100) sugg.clear();
    let f = null;
    try { f = fitBike(rowFor(model, i), state.body, state.style, barParts()); } catch { f = null; }
    sugg.set(key, f);
  }
  return sugg.get(key);
}
// state.setup with the fit's suggestion in the gaps (only while the rider is on).
function drawnSetup(model) {
  const s = state.setup;
  if (!riderOn() || !model) return s;
  const i = model === state.model ? state.size : state.compare?.model === model ? state.compare.size : null;
  const f = i == null ? null : suggestion(model, i);
  if (!f) return s;
  const x = f.solution.setup;
  const hasSaddle = Array.isArray(s.saddle) || s.saddle?.height != null || s.saddleHeight != null;   // type/tilt alone isn't a height
  return {
    ...s,
    stem: s.stem?.length != null ? s.stem : { ...(s.stem || {}), length: x.stem_length, angle: s.stem?.angle ?? x.stem_angle },
    spacers: s.spacers ?? x.spacers_mm,
    saddle: hasSaddle ? s.saddle : { ...(s.saddle || {}), height: f.targets.saddleHeight, setback: f.targets.setback },
    crank: s.crank ?? s.fitCrank ?? f.targets.crank,
  };
}

// Rider setup + strain for a frame with the drawn parts (math only).
function riderFit(model, size, row = rowFor(model, size)) {
  const { cfg } = configOf(model, row);
  const points = partPoints(framePoints(row), row, cfg);
  const { setup, opts } = alignRider({ setup: { style: state.style, parts: { bar_width: cfg.bar.width }, cleat: state.setup.cleat ?? null } }, points);
  if (state.setup.cleat?.stance) opts.pedalZ += state.setup.cleat.stance;   // wider stance: cleats moved in / longer axles
  const angles = fitAngles(row, state.body, setup);
  return { cfg, points, setup, opts, strain: strainOf(angles), angles };
}

/** Strain for what is drawn (rider on), or null (the Fit tab then lists its suggestion's strain). */
export function drawnStrain(model, size) {
  if (!riderOn()) return null;
  try { return riderFit(model, size).strain; } catch { return null; }
}

// ---------- build / remove ----------
function keyNow() {
  return JSON.stringify([state.model?.id, state.size, state.body, state.style, state.setup, state.showParts, state.wheels, lookNow(), rigKey()]);
}
const lookNow = () => (state.riderLook === 'scan' && scanDoc ? 'scan' : 'mannequin');
const rigKey = () => (scanDoc ? `${scanDoc.date}|${scanDoc.points.length}|${JSON.stringify(scanDoc.landmarks)}` : '');

// ---------- the scan as the rider ----------
function scanRig() {
  if (!scanDoc) return null;
  if (rigOf !== rigKey()) {
    try { rig = prepareScanRider(scanDoc); } catch (e) { console.warn('scan rider:', e); rig = null; }
    rigOf = rigKey();
  }
  return rig;
}
let dotTex = null;
function scanPoints(r) {
  dotTex ??= (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 32;
    const g = c.getContext('2d');
    g.beginPath(); g.arc(16, 16, 15, 0, 2 * Math.PI); g.fillStyle = '#fff'; g.fill();
    return new THREE.CanvasTexture(c);
  })();
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(r.P.length), 3));
  const lin = (v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
  const col = r.colors ? Float32Array.from(r.colors, lin) : new Float32Array(r.P.length).fill(0.55);
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  // dot size from the scan's spacing (skin ~1.9 m² at 1780 mm), so a sparse scan still reads as a surface
  const spacing = Math.sqrt((1.9e6 * (r.H / 1780) ** 2) / r.n);
  const mat = new THREE.PointsMaterial({ size: Math.min(30, Math.max(9, spacing * 2.2)), sizeAttenuation: true, vertexColors: true, map: dotTex, alphaTest: 0.5 });
  const pts = new THREE.Points(geo, mat);
  pts.name = 'rider-scan';
  pts.frustumCulled = false;
  return pts;
}
function poseScan() {
  if (!R?.scan) return;
  const pose = riderPose(R.row, state.body, R.setup, state.crank);
  const attr = R.scan.geometry.attributes.position;
  poseScanRider(R.rig, riderJoints(pose, R.opts), attr.array);
  attr.needsUpdate = true;
}

function removeRider() {
  if (!R) return;
  dropScan();
  disposeRider(R.group);
  dropDrive();
  R = null;
  if (state.riderDrive) { state.riderDrive = false; redraw(); }
  showCtl(false);
}

function dropScan() {
  if (!R?.scan) return;
  R.scan.removeFromParent();
  R.scan.geometry.dispose();
  R.scan.material.dispose();
  R.scan = null;
}
function dropDrive() {
  if (!R?.drive) return;
  R.drive.traverse((o) => { if (o.geometry && !o.geometry.userData.shared) o.geometry.dispose(); });
  R.drive.removeFromParent();
  R.drive = null;
}

function drawDrive() {
  dropDrive();
  const g = new THREE.Group();
  g.name = 'rider-drive';
  addParts(g, framePoints(R.row), R.row, { ...R.cfg, crankAngle: toPartsCrank(state.crank),
    show: { wheels: false, brakes: false, cockpit: false, saddle: false, drivetrain: true } }, MATS);
  scene.add(g);
  R.drive = g;
  R.driveAngle = state.crank;
}

function buildNow() {
  const old = R;
  if (old) { dropScan(); disposeRider(old.group); dropDrive(); }
  const row = rowFor(state.model, state.size);
  let f;
  try { f = riderFit(state.model, state.size, row); } catch { R = null; return; }
  const group = buildRider(riderPose(row, state.body, f.setup, state.crank), state.body, f.opts, riderColors(css));
  updateRider(group, riderPose(row, state.body, f.setup, state.crank), f.strain);
  setAnnotations(group, state.riderAngles);
  scene.add(group);
  R = { group, key: keyNow(), row, setup: f.setup, strain: f.strain, cfg: f.cfg, points: f.points, opts: f.opts, drive: null, bike: stage.current, scan: null, rig: null };
  const r = lookNow() === 'scan' ? scanRig() : null;
  if (r) {
    // the mannequin stays for its joints, angle arcs and glow; only its body is hidden
    for (const m of Object.values(group.userData.rider.meshes)) m.visible = false;
    R.rig = r;
    R.scan = scanPoints(r);
    scene.add(R.scan);
    poseScan();
  }
  showLook();
  if (!state.riderDrive) { state.riderDrive = true; redraw(); }
  R.bike = stage.current;
  drawDrive();
  showCtl(true);
}

let framed = false;   // camera in the tall framing (follows the toggle, not every rebuild or morph)
function frame(now) {
  if (riderOn() !== framed) { framed = riderOn(); setTall(framed); setCamera(state.view); }
  const want = riderOn() && state.model && stage.current && !state.anim;
  if (!want) { if (R) removeRider(); lastT = 0; return; }
  if (!R || R.key !== keyNow()) buildNow();
  if (!R) return;
  if (playing) {
    const dt = lastT ? Math.min(0.05, (now - lastT) / 1000) : 0;
    lastT = now;
    setCrank(state.crank + dt * RPM * 6, false);
  }
  if (R.driveAngle !== state.crank) {
    updateRider(R.group, riderPose(R.row, state.body, R.setup, state.crank));
    poseScan();
    drawDrive();
  }
}

export function setCrank(deg, ui = true) {
  state.crank = ((deg % 360) + 360) % 360;
  if (ctl && (ui || Math.round(state.crank) % 3 === 0)) {
    ctl.querySelector('#rider-crank').value = Math.round(state.crank);
  }
}
export function setPlaying(on) {
  playing = !!on;
  lastT = 0;
  if (ctl) {
    const b = ctl.querySelector('#rider-play');
    b.setAttribute('aria-pressed', String(playing));
    b.textContent = playing ? 'Pause' : 'Pedal';
  }
}
export function setAngles(on) {
  state.riderAngles = !!on;
  remember({ riderAngles: state.riderAngles });
  if (R) { setAnnotations(R.group, state.riderAngles); updateRider(R.group, riderPose(R.row, state.body, R.setup, state.crank)); }
  ctl?.querySelector('#rider-angles').setAttribute('aria-pressed', String(state.riderAngles));
}

// Measurement labels clutter the rider view: showing the rider turns them off, hiding it restores the rider's own
// dims choice from before.
let dimsBefore = null;
function riderDims(on) {
  const box = document.querySelector('#dims');
  if (on && dimsBefore == null) { dimsBefore = state.dims; state.dims = false; }
  else if (!on && dimsBefore != null) { state.dims = dimsBefore; dimsBefore = null; }
  if (box) box.checked = state.dims;
}

/** The Fit tab's toggle. */
export function setRiderShown(on) {
  state.showRider = !!on;
  remember({ showRider: state.showRider });
  riderDims(state.showRider);
  if (!state.showRider) { setPlaying(false); removeRider(); }
  redraw();  // the parts follow the fit's suggestion while the rider is on
  emit('setup', ['showRider']);
}

// Pedal / crank / angles controls, over the viewer next to the camera buttons.
function makeCtl() {
  ctl = document.createElement('div');
  ctl.className = 'rider-ctl';
  ctl.id = 'rider-ctl';
  ctl.hidden = true;
  ctl.setAttribute('role', 'group');
  ctl.setAttribute('aria-label', 'Rider');
  ctl.innerHTML = `<button type="button" id="rider-play" aria-pressed="false">Pedal</button>
    <input type="range" id="rider-crank" min="0" max="359" step="1" value="${Math.round(state.crank)}" aria-label="Crank angle (0° = right pedal at the top)">
    <button type="button" id="rider-angles" aria-pressed="${state.riderAngles}" title="Joint angles on the rider">Angles</button>
    <span class="seg rider-look" id="rider-look" role="group" aria-label="Rider" hidden>
      <button type="button" data-look="scan" title="Your body scan">Me</button><button type="button" data-look="mannequin">Mannequin</button></span>`;
  host.append(ctl);
  // what the scan rider had to guess (landmarks that look off), over the view
  const note = document.createElement('p');
  note.className = 'rider-note';
  note.id = 'rider-note';
  note.hidden = true;
  note.setAttribute('role', 'status');
  note.innerHTML = '<span></span> <button type="button" class="link" aria-label="Close">Close</button>';
  note.querySelector('button').onclick = () => { noteClosed = rigOf; note.hidden = true; };
  host.append(note);
  ctl.querySelector('#rider-play').onclick = () => setPlaying(!playing);
  ctl.querySelector('#rider-crank').oninput = (e) => { setPlaying(false); setCrank(+e.target.value); };
  ctl.querySelector('#rider-angles').onclick = () => setAngles(!state.riderAngles);
  ctl.querySelector('#rider-look').onclick = (e) => { const b = e.target.closest('[data-look]'); if (b) setLook(b.dataset.look); };
}
/** 'scan' (your body scan, when there is one) or 'mannequin'. */
export function setLook(look) {
  state.riderLook = look === 'mannequin' ? 'mannequin' : 'scan';
  remember({ riderLook: state.riderLook });
  showLook();
}
function showLook() {
  const note = document.querySelector('#rider-note');
  if (note) {
    const notes = R?.scan ? R.rig.notes : [];
    note.hidden = !notes.length || noteClosed === rigOf;
    note.querySelector('span').textContent = notes.join(' ');
  }
  const el = ctl?.querySelector('#rider-look');
  if (!el) return;
  el.hidden = !scanDoc;
  el.querySelectorAll('[data-look]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.look === lookNow())));
}
function showCtl(on) { if (ctl) ctl.hidden = !on; if (!on) { const n = document.querySelector('#rider-note'); if (n) n.hidden = true; } }

export function initRider() {
  const mem = recall();
  if (mem.showRider) { state.showRider = true; if (mem.body) riderDims(true); }
  if (mem.riderAngles) state.riderAngles = true;
  if (mem.riderLook) state.riderLook = mem.riderLook;
  on('scan', (s) => { scanDoc = s && s.points && s.landmarks ? s : null; showLook(); });   // the rider rebuilds (keyNow)
  setSetupHook((model) => drawnSetup(model));
  makeCtl();
  onFrame(frame);
  addMaterials(() => { if (R) setRiderColors(R.group, riderColors(css)); });
  on('fit', () => { if (state.showRider) redraw(); });   // the suggestion follows the body

  // For tests.
  window.__rider = {
    get on() { return !!R; },
    get group() { return R?.group ?? null; },
    get state() { return R && { row: R.row, setup: R.setup, strain: R.strain, points: R.points, crank: state.crank, playing }; },
    get look() { return R ? (R.scan ? 'scan' : 'mannequin') : null; },
    get scan() { return R?.scan ?? null; },
    get rig() { return R?.rig ?? null; },
    setCrank, setPlaying, setAngles, setRiderShown, setLook,
    // drawn contact points vs the rider's joints (world mm): saddle/pelvis, hands/hoods, feet/pedals
    check() {
      if (!R) return null;
      const g = R.group;
      g.updateMatrixWorld(true);
      const pos = (n) => g.getObjectByName(n).getWorldPosition(new THREE.Vector3());
      const pelvis = new THREE.Box3().setFromObject(g.getObjectByName('pelvis'), true);
      const P = partPoints(framePoints(R.row), R.row, { ...R.cfg, crankAngle: toPartsCrank(state.crank) });
      const d = (v, p) => Math.hypot(v.x - p[0], v.y - p[1], v.z - p[2]);
      const handR = riderPose(R.row, state.body, R.setup, state.crank).joints.grip;
      return {
        saddleGap: Math.abs(pelvis.min.y - P.saddle[1]),
        pelvisOverSaddle: pelvis.min.x <= P.saddle[0] && pelvis.max.x >= P.saddle[0],
        handR: Math.hypot(handR[0] - P.hoodsR[0], handR[1] - P.hoodsR[1]),
        footR: d(pos('shoeR'), P.pedalR), footL: d(pos('shoeL'), P.pedalL),
        drive: !!R.drive, bikeDrive: !state.riderDrive,
      };
    },
    perf(n = 60) {
      const t0 = performance.now();
      for (let i = 0; i < n; i++) { state.crank = (state.crank + 6) % 360; updateRider(R.group, riderPose(R.row, state.body, R.setup, state.crank)); drawDrive(); }
      return +((performance.now() - t0) / n).toFixed(2);
    },
  };
}
