// Body model page (static/body.html): combine several phone scans of yourself into one point cloud, measure it, and
// send it to the Fit tab. Math in static/merge.js, heavy steps in ui/merge-worker.js.
//
// Each scan keeps its own points (mm, y up, as loaded) plus:
//   mask  which points are you (1) and which are room (0), set by "Click on yourself" and the eraser
//   T     rigid transform into the world = the anchor's space, floor at y = 0 (see merge.js)
//   limbs { codes, w, T } after "Line up arms and legs": which part each point is, and each part's turn (world ->
//         world, after T) into the anchor's pose; such a scan is drawn with its points moved, not with a matrix
//   part  what the scan shows: 'body' (whole body) or one body part ('handL', 'footR', 'head'... see SCAN_PARTS), null
//         until known. The anchor is always a whole body; a part scan is lined up on that part of the anchor, and in
//         the combination its points replace the less detailed scans' points there (mergeClouds)
//   scale mm per file unit (guessed from the size, or chosen), cell: the point spacing it was loaded at (mm)
// A scan that isn't lined up yet is drawn beside the anchor, not on top of it. The anchor has a skeleton (skel: its
// joints in the world and the part of each point) and corrections to it (jfix: joint -> its own coordinates).
import * as THREE from 'three';
import { OrbitControls } from '../vendor/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from '../vendor/CSS2DRenderer.js';
import { IDENTITY, apply, compose, yawT, moveT, solvePairs, sampleIdx, pick, findFloor, deform, JOINTS, PARTS, LIMBS, noiseLimit,
  SCAN_PARTS, partInfo, partPoints, partOwnership, mergeClouds, guessPart, loadCell } from '../merge.js';
import { packPoints, packColors } from '../scan.js';

const $ = (s) => document.querySelector(s);
const tok = (n) => getComputedStyle(document.body).getPropertyValue(n).trim();
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const mm = (v) => (v == null || !Number.isFinite(v) ? '—' : `${Math.round(v)}`);

// ---------------------------------------------------------------------------------------------------------------
// worker calls
// ---------------------------------------------------------------------------------------------------------------
const worker = new Worker(new URL('./merge-worker.js', import.meta.url), { type: 'module' });
let seq = 0;
const waiting = new Map();
worker.onmessage = (e) => {
  const w = waiting.get(e.data.id);
  waiting.delete(e.data.id);
  if (e.data.error) w.reject(new Error(e.data.error)); else w.resolve(e.data);
};
const call = (msg, transfer = []) => new Promise((resolve, reject) => {
  const id = ++seq;
  waiting.set(id, { resolve, reject });
  worker.postMessage({ ...msg, id }, transfer);
});
let busyN = 0;
async function busy(text, fn) {
  busyN++;
  $('#busy').hidden = false;
  $('#busy span').textContent = text;
  try { return await fn(); } catch (err) { flash(err.message); return null; } finally {
    if (--busyN === 0) $('#busy').hidden = true;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// transforms
// ---------------------------------------------------------------------------------------------------------------
const inverse = (T) => {
  const R = T.R, Rt = [R[0], R[3], R[6], R[1], R[4], R[7], R[2], R[5], R[8]];
  return { R: Rt, t: [0, 1, 2].map((r) => -(Rt[r * 3] * T.t[0] + Rt[r * 3 + 1] * T.t[1] + Rt[r * 3 + 2] * T.t[2])) };
};
const m4 = (T) => new THREE.Matrix4().set(T.R[0], T.R[1], T.R[2], T.t[0], T.R[3], T.R[4], T.R[5], T.t[1], T.R[6], T.R[7], T.R[8], T.t[2], 0, 0, 0, 1);
const at = (T, v) => Array.from(apply(T, Float32Array.from(v)));

// ---------------------------------------------------------------------------------------------------------------
// state
// ---------------------------------------------------------------------------------------------------------------
const scans = [];
let anchorId = null, selId = null, nextId = 1;
let tool = null;            // 'isolate' | 'erase' | 'pairs' | 'joint' | 'noise' | null
let colour = 'photo';
let pairs = [];             // [{ a: world xyz | null, b: scan xyz | null }]
let combined = null;        // last measured combination: { scan, names }
let measured = null;        // { cols: [{ name, tint, m | null, error }], comb }
let brush = 50;
let allowTilt = false;
let showJoints = false;
let jointSel = 'shoulderL';
const limbChoice = { arms: true, legs: true };
// noise: points far from their neighbours. The tool marks them (scores per scan) for you to remove; the automatic
// option leaves them out of everything (s.auto) without touching your cut-out, judged against all the scans together.
const noise = { scope: 'scan', alpha: 2.5, k: 12, scores: new Map() };   // scan id -> Float32Array per point (NaN: not scored)
const autoClean = { on: false, alpha: 2.5, pending: null };
const anchor = () => scans.find((s) => s.id === anchorId);
const sel = () => scans.find((s) => s.id === selId);
/** kept: in your cut-out and not left out as noise by the automatic cleaning */
const keepAt = (s, i) => s.mask[i] && !(s.auto && s.auto[i]);
const keptCount = (s) => { let k = 0; for (let i = 0; i < s.mask.length; i++) if (keepAt(s, i)) k++; return k; };
const keepMask = (s) => (s.auto ? Uint8Array.from(s.mask, (v, i) => (v && !s.auto[i] ? 1 : 0)) : s.mask);
const maskIdx = (s) => { const out = []; for (let i = 0; i < s.mask.length; i++) if (s.mask[i]) out.push(i); return Uint32Array.from(out); };
const roomy = (s) => s.floorY != null && !s.isolated;
/** drawn with its limbs turned into the anchor's pose */
const isDeformed = (s) => !!(s.limbs && s.aligned && s.id !== anchorId && !(tool === 'pairs' && s.id === selId));
/** world positions of some of a scan's points (indices), limbs turned when they are */
function worldOf(s, idx) {
  const base = apply(s.T, pick(s.p, idx));
  if (!isDeformed(s)) return base;
  return deform(base, Uint8Array.from(idx, (i) => s.limbs.codes[i]), Float32Array.from(idx, (i) => s.limbs.w[i]), s.limbs.T);
}
const expand = (s, idx, vals, Type, fill) => { const out = new Type(s.mask.length).fill(fill); idx.forEach((i, k) => { out[i] = vals[k]; }); return out; };

// ---------------------------------------------------------------------------------------------------------------
// scene
// ---------------------------------------------------------------------------------------------------------------
const stage = $('#stage');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(devicePixelRatio || 1);
stage.prepend(renderer.domElement);
const labels = new CSS2DRenderer();
labels.domElement.className = 'bm-labels';
stage.append(labels.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(35, 1, 10, 60000);
camera.position.set(1800, 1400, 3600);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.screenSpacePanning = true;
controls.zoomToCursor = true;            // scroll zooms toward what's under the pointer
controls.minDistance = 120;
controls.maxDistance = 20000;
controls.rotateSpeed = 0.8;
controls.target.set(0, 900, 0);
// left: turn (Shift/Ctrl/Cmd + left: move), middle or right: move, scroll: zoom. The eraser takes the left button.
const BUTTONS = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.PAN };
Object.assign(controls.mouseButtons, BUTTONS);
let grid = null;
function themeScene() {
  scene.background = new THREE.Color(tok('--scene') || '#e9e6df');
  if (grid) { scene.remove(grid); grid.geometry.dispose(); }
  grid = new THREE.GridHelper(4000, 40, tok('--grid') || '#b9b4a8', tok('--line') || '#dcd8cf');
  scene.add(grid);
  scans.forEach(rebuild);
}
const dot = (() => {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const g = c.getContext('2d');
  g.beginPath(); g.arc(16, 16, 15, 0, 2 * Math.PI); g.fillStyle = '#fff'; g.fill();
  return new THREE.CanvasTexture(c);
})();
const keptMat = new THREE.PointsMaterial({ size: 11, sizeAttenuation: true, vertexColors: true, map: dot, alphaTest: 0.5 });
const cutMat = new THREE.PointsMaterial({ size: 9, sizeAttenuation: true, map: dot, alphaTest: 0.5, transparent: true, opacity: 0.35, depthWrite: false });
const brushMesh = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), new THREE.MeshBasicMaterial({ color: 0xdc2626, transparent: true, opacity: 0.25, depthWrite: false }));
brushMesh.visible = false;
scene.add(brushMesh);

function resize() {
  const w = stage.clientWidth, h = stage.clientHeight;
  renderer.setSize(w, h);
  labels.setSize(w, h);
  camera.aspect = w / Math.max(1, h);
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(stage);
resize();
(function loop() {
  requestAnimationFrame(loop);
  controls.update();
  renderer.render(scene, camera);
  labels.render(scene, camera);
})();
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', themeScene);

// ---------------------------------------------------------------------------------------------------------------
// drawing each scan
// ---------------------------------------------------------------------------------------------------------------
const TINTS = ['--scan-1', '--scan-2', '--scan-3', '--scan-4', '--scan-5'];
const tintOf = (s) => tok(TINTS[s.tint % TINTS.length]);
const lin = (v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };

/** Where a scan is drawn: lined up (or the anchor) at T, otherwise beside the anchor. In pairs mode the selected
 *  scan always sits beside the anchor, so you can click the same spot on each. */
function shownT(s) {
  if (s.id === anchorId) return s.T;
  if (s.aligned && !(tool === 'pairs' && s.id === selId)) return s.T;
  return besideT(s);
}
function besideT(s) {
  const a = anchor();
  let ax = 0, az = 0;
  if (a) {
    const box = worldBox(a);
    ax = box.max.x; az = (box.min.z + box.max.z) / 2;
  }
  let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < s.mask.length; i += 7) {
    if (!s.mask[i]) continue;
    for (let k = 0; k < 3; k++) { const v = s.p[i * 3 + k]; lo[k] = Math.min(lo[k], v); hi[k] = Math.max(hi[k], v); }
  }
  const floor = s.floorY ?? lo[1];
  const order = scans.filter((x) => x.id !== anchorId && (!x.aligned || (tool === 'pairs' && x.id === selId))).indexOf(s);
  return moveT(ax + 350 + Math.max(0, order) * 900 - lo[0], -floor, az - (lo[2] + hi[2]) / 2);
}
function worldBox(s) {
  const box = new THREE.Box3();
  const v = new THREE.Vector3(), M = m4(s.T);
  for (let i = 0; i < s.mask.length; i += 5) if (s.mask[i]) box.expandByPoint(v.fromArray(s.p, i * 3).applyMatrix4(M));
  return box;
}

function rebuild(s) {
  for (const o of [s.objKept, s.objCut]) if (o) { scene.remove(o); o.geometry.dispose(); }
  const n = s.mask.length;
  const kept = [], cut = [];
  for (let i = 0; i < n; i++) (keepAt(s, i) ? kept : cut).push(i);
  s.keptIdx = Uint32Array.from(kept);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(isDeformed(s) ? worldOf(s, s.keptIdx) : pick(s.p, s.keptIdx), 3));
  g.setAttribute('color', new THREE.BufferAttribute(colours(s), 3));
  s.objKept = new THREE.Points(g, keptMat);
  s.objKept.userData.scan = s;
  const step = Math.max(1, Math.round(cut.length / 120000));
  s.cutIdx = Uint32Array.from(cut.filter((_, k) => k % step === 0));
  const cg = new THREE.BufferGeometry();
  cg.setAttribute('position', new THREE.BufferAttribute(pick(s.p, s.cutIdx), 3));
  s.objCut = new THREE.Points(cg, cutMat);
  s.objCut.userData.scan = s;
  s.objCut.userData.cut = true;
  for (const o of [s.objKept, s.objCut]) { o.matrixAutoUpdate = false; scene.add(o); }
  place(s);
}
function place(s) {
  const M = m4(shownT(s));
  for (const o of [s.objKept, s.objCut]) if (o) { o.matrix.copy(M); o.matrixWorldNeedsUpdate = true; }
  if (isDeformed(s)) s.objKept.matrix.identity();   // its points are already in the world
  s.objKept.visible = !s.hidden;
  s.objCut.visible = !s.hidden && $('#showcut').checked;
}
function colours(s) {
  const out = baseColours(s);
  const sc = tool === 'noise' && noise.scores.get(s.id);
  if (sc) {   // marked noise in red over the usual colours
    const lim = noiseLimitOf(s.id), red = new THREE.Color(tok('--fit-bad'));
    s.keptIdx.forEach((i, k) => { if (sc[i] > lim) { out[k * 3] = red.r; out[k * 3 + 1] = red.g; out[k * 3 + 2] = red.b; } });
  }
  return out;
}
function baseColours(s) {
  const idx = s.keptIdx, out = new Float32Array(idx.length * 3);
  const set = (k, c) => { out[k * 3] = c.r; out[k * 3 + 1] = c.g; out[k * 3 + 2] = c.b; };
  if (colour === 'photo' && s.c) {
    idx.forEach((i, k) => { out[k * 3] = lin(s.c[i * 3]); out[k * 3 + 1] = lin(s.c[i * 3 + 1]); out[k * 3 + 2] = lin(s.c[i * 3 + 2]); });
  } else if (colour === 'parts' && partsOf(s)) {
    const codes = partsOf(s), pal = PARTS.map((p) => new THREE.Color(tok(`--seg-${p.code}`)));
    idx.forEach((i, k) => set(k, pal[codes[i]]));
  } else if (colour === 'fit' && s.dist && s.id !== anchorId) {
    const good = new THREE.Color(tok('--fit-good')), mid = new THREE.Color(tok('--fit-mid')), bad = new THREE.Color(tok('--fit-bad'));
    const c = new THREE.Color();
    idx.forEach((i, k) => {
      const d = s.dist[i];
      if (!Number.isFinite(d)) c.set(tok('--cut'));
      else if (d <= 10) c.copy(good);
      else if (d <= 25) c.copy(good).lerp(mid, (d - 10) / 15);
      else c.copy(mid).lerp(bad, Math.min(1, (d - 25) / 15));
      set(k, c);
    });
  } else {
    const c = new THREE.Color(colour === 'fit' || colour === 'parts' ? tok('--cut') : tintOf(s));
    if (colour === 'photo') c.set('#9c978d');
    for (let k = 0; k < idx.length; k++) set(k, c);
  }
  return out;
}
const partsOf = (s) => (s.id === anchorId ? s.skel?.codes : s.limbs?.codes) || null;
function recolour() {
  for (const s of scans) s.objKept.geometry.setAttribute('color', new THREE.BufferAttribute(colours(s), 3));
  legend();
}
function placeAll() { scans.forEach(place); drawPins(); }

// ---------------------------------------------------------------------------------------------------------------
// camera
// ---------------------------------------------------------------------------------------------------------------
const VIEWS = { three: [0.55, 0.22, 1], front: [0, 0.02, 1], side: [1, 0.02, 0], top: [0, 1, 0.001] };
let view = 'three';
function frame(v = view, box = null) {
  view = v;
  if (!box) {
    box = new THREE.Box3();
    for (const s of scans) if (!s.hidden && s.objKept) { s.objKept.geometry.computeBoundingBox(); box.union(s.objKept.geometry.boundingBox.clone().applyMatrix4(s.objKept.matrix)); }
  }
  if (box.isEmpty()) box.set(new THREE.Vector3(-400, 0, -200), new THREE.Vector3(400, 1800, 200));
  const c = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
  const r = Math.max(size.x, size.y, size.z) * 0.5;
  const dist = (r / Math.sin((camera.fov * Math.PI) / 360)) * 1.3;
  camera.up.set(0, 1, 0);
  fly(c, c.clone().add(new THREE.Vector3(...VIEWS[v]).normalize().multiplyScalar(dist)));
  document.querySelectorAll('#cams button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.v === v));
}
$('#cams').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) frame(b.dataset.v); });

// camera moves: a short glide (none when the reader asks for less motion)
let flight = null;
function fly(target, position, ms = 380) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || !flight && ms === 0) ms = 0;
  const t0 = controls.target.clone(), p0 = camera.position.clone(), start = performance.now();
  flight = { target, position };
  const step = (now) => {
    if (flight?.target !== target) return;   // a newer move took over
    const x = ms ? Math.min(1, (now - start) / ms) : 1, e = x * x * (3 - 2 * x);
    controls.target.lerpVectors(t0, target, e);
    camera.position.lerpVectors(p0, position, e);
    if (x < 1) requestAnimationFrame(step); else flight = null;
  };
  requestAnimationFrame(step);
}
/** zoom by a factor toward the orbit centre (<1 closer) */
function zoomBy(f) {
  const off = camera.position.clone().sub(controls.target);
  const len = Math.min(controls.maxDistance, Math.max(controls.minDistance, off.length() * f));
  fly(controls.target.clone(), controls.target.clone().add(off.setLength(len)), 220);
}
/** turn the view about the vertical through the orbit centre, or tilt it up/down (degrees) */
function orbitBy(yaw, pitch = 0) {
  const off = camera.position.clone().sub(controls.target);
  const sph = new THREE.Spherical().setFromVector3(off);
  sph.theta += (yaw * Math.PI) / 180;
  sph.phi = Math.min(Math.PI - 0.05, Math.max(0.05, sph.phi - (pitch * Math.PI) / 180));
  fly(controls.target.clone(), controls.target.clone().add(new THREE.Vector3().setFromSpherical(sph)), 220);
}
/** move the view sideways/up by a share of what's on screen */
function panBy(dx, dy) {
  const dist = camera.position.distanceTo(controls.target);
  const h = 2 * dist * Math.tan((camera.fov * Math.PI) / 360);
  const right = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 0), up = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 1);
  const d = right.multiplyScalar(dx * h).add(up.multiplyScalar(dy * h));
  fly(controls.target.clone().add(d), camera.position.clone().add(d), 200);
}
// double-click on the model: turn and zoom about that spot from now on
renderer.domElement.addEventListener('dblclick', (e) => {
  if (tool === 'isolate' || tool === 'pairs' || tool === 'joint') return;   // there a click already did something
  const h = hitAt(e, scans.flatMap((s) => [s.objKept, s.objCut]));
  if (!h) return;
  const off = camera.position.clone().sub(controls.target);
  off.setLength(Math.max(controls.minDistance * 2, off.length() * 0.6));
  fly(h.point.clone(), h.point.clone().add(off));
});
$('#nav').addEventListener('click', (e) => {
  const b = e.target.closest('[data-nav]');
  if (!b) return;
  ({ in: () => zoomBy(0.7), out: () => zoomBy(1.4), left: () => orbitBy(-30), right: () => orbitBy(30), up: () => orbitBy(0, 15),
     down: () => orbitBy(0, -15), fit: () => frame(view) })[b.dataset.nav]();
});
// keys (not while typing): arrows turn, Shift+arrows move, + / - zoom, F fits, 1-4 views, Ctrl/Cmd+Z undoes
addEventListener('keydown', (e) => {
  if (e.target.closest?.('input, textarea, select') || e.altKey) return;
  const k = e.key;
  if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === 'z') { e.preventDefault(); undoLast(); return; }
  if (e.ctrlKey || e.metaKey) return;
  const go = {
    ArrowLeft: () => (e.shiftKey ? panBy(-0.08, 0) : orbitBy(-15)), ArrowRight: () => (e.shiftKey ? panBy(0.08, 0) : orbitBy(15)),
    ArrowUp: () => (e.shiftKey ? panBy(0, 0.08) : orbitBy(0, 10)), ArrowDown: () => (e.shiftKey ? panBy(0, -0.08) : orbitBy(0, -10)),
    '+': () => zoomBy(0.75), '=': () => zoomBy(0.75), '-': () => zoomBy(1.33), _: () => zoomBy(1.33),
    f: () => frame(view), F: () => frame(view), 1: () => frame('three'), 2: () => frame('front'), 3: () => frame('side'), 4: () => frame('top'),
    Escape: () => tool && setTool(null),
  }[k];
  if (!go || !scans.length) return;
  e.preventDefault();
  go();
});
function hint() {
  $('#hint').innerHTML = tool === 'erase'
    ? 'Drag to erase · right-drag turns · middle-drag moves · scroll zooms'
    : 'Drag to turn · right-drag or Shift-drag moves · scroll zooms where you point · double-click to centre there';
}
$('#colour').addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  setColour(b.dataset.c);
  if (b.dataset.c === 'parts' && anchor() && !anchor().skel) { await skeletonOf(anchor()); recolour(); }
});
$('#showcut').addEventListener('change', placeAll);
function legend() {
  const el = $('#legend');
  if (colour === 'scan' && scans.length) {
    el.innerHTML = scans.map((s) => `<span><i style="background:${tintOf(s)}"></i>${esc(s.name)}</span>`).join('');
  } else if (colour === 'parts') {
    el.innerHTML = [[0, 'Body'], [1, 'Upper arms'], [2, 'Forearms'], [5, 'Thighs'], [6, 'Shins']]
      .map(([c, t]) => `<span><i style="background:var(--seg-${c})"></i>${t}</span>`).join('') + (anchor()?.skel ? '' : '<span class="muted">Line up arms and legs to see the parts</span>');
  } else if (colour === 'fit' && scans.length > 1) {
    el.innerHTML = `<span><i style="background:var(--fit-good)"></i>within 10 mm</span><span><i style="background:var(--fit-mid)"></i>25 mm</span><span><i style="background:var(--fit-bad)"></i>4 cm or more</span><span><i style="background:var(--cut)"></i>anchor</span>`;
  } else { el.hidden = true; return; }
  el.hidden = false;
}

// ---------------------------------------------------------------------------------------------------------------
// loading
// ---------------------------------------------------------------------------------------------------------------
const MESH = /\.(ply|obj|stl|glb|gltf|usdz)$/i;
async function addFiles(list) {
  const files = [...list];
  const extras = files.filter((f) => !MESH.test(f.name));
  for (const f of files.filter((x) => MESH.test(x.name))) {
    if (f.size > 400 * 1048576) { flash(`${f.name} is over 400 MB. Export a lighter version.`); continue; }
    const bufs = await Promise.all([f, ...(/\.obj$/i.test(f.name) ? extras : [])].map(async (x) => ({ name: x.name, buffer: await x.arrayBuffer() })));
    await addBuffers(bufs);
  }
}
async function addBuffers(bufs) {
  const name = bufs[0].name.replace(/\.[^.]+$/, '').replace(/[-_ ]?export$/i, '') || 'Scan';
  const r = await busy(`Reading ${name}…`, () => call({ op: 'load', files: bufs }, bufs.map((b) => b.buffer)));
  if (!r) return null;
  const s = { id: nextId++, name, p: r.p, c: r.c, floorY: r.floorY, up: r.up, units: r.units, scale: r.scale, cell: r.cell,
    part: r.part, notes: r.notes, mask: new Uint8Array(r.p.length / 3).fill(1), T: IDENTITY(), aligned: false, isolated: false,
    hidden: false, dist: null, fit: null, undo: [], tint: scans.length };
  scans.push(s);
  if (!anchorId && s.part === 'body') anchorId = s.id;   // the anchor is a whole body: a hand scan waits for one
  selId = s.id;
  rebuild(s);
  if (s.id === anchorId) normalizeAnchor();
  if (roomy(s)) setTool('isolate'); else setTool(null);
  frame(view);
  render();
  return s;
}
const drop = $('#drop');
$('#files').addEventListener('change', (e) => { addFiles(e.target.files); e.target.value = ''; });
for (const el of [drop, stage]) {
  el.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  el.addEventListener('dragleave', () => drop.classList.remove('over'));
  el.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); addFiles(e.dataTransfer.files); });
}

/** Put the anchor's floor at y = 0 and centre it over the origin; everything lined up to it moves with it. */
function normalizeAnchor() {
  const a = anchor();
  if (!a) return;
  let x = 0, z = 0, n = 0, low = Infinity;
  const ys = [];
  for (let i = 0; i < a.mask.length; i++) {
    if (!a.mask[i]) continue;
    x += a.p[i * 3]; z += a.p[i * 3 + 2]; n++;
    if (i % 3 === 0) ys.push(a.p[i * 3 + 1]);
  }
  ys.sort((p, q) => p - q);
  low = a.floorY ?? ys[Math.floor(ys.length * 0.003)] ?? 0;
  const next = moveT(-x / n, -low, -z / n);
  const D = compose(next, inverse(a.T));
  const Dinv = inverse(D);
  for (const s of scans) {
    if (s.id !== anchorId && s.aligned) s.T = compose(D, s.T);
    if (s.limbs) for (const c of Object.keys(s.limbs.T)) s.limbs.T[c] = compose(D, compose(s.limbs.T[c], Dinv));
  }
  if (a.skel) for (const k of Object.keys(a.skel.J)) a.skel.J[k] = at(D, a.skel.J[k]);
  a.T = next;
  combined = null;
  placeAll();
}

// ---------------------------------------------------------------------------------------------------------------
// picking in the view
// ---------------------------------------------------------------------------------------------------------------
const ray = new THREE.Raycaster();
ray.params.Points.threshold = 7;
function hitAt(e, objs) {
  const r = renderer.domElement.getBoundingClientRect();
  const v = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(v, camera);
  const hits = ray.intersectObjects(objs.filter((o) => o && o.visible), false);
  return hits[0] || null;
}
/** the scan point a ray hit (its own coordinates), whether the scan is drawn moved, turned or with turned limbs */
const rawOfHit = (h) => {
  const s = h.object.userData.scan, i = (h.object.userData.cut ? s.cutIdx : s.keptIdx)[h.index];
  return [s.p[i * 3], s.p[i * 3 + 1], s.p[i * 3 + 2]];
};

let down = null;
let lastClick = { t: 0, x: 0, y: 0 };
renderer.domElement.addEventListener('pointerdown', (e) => {
  down = { x: e.clientX, y: e.clientY, button: e.button };
  if (tool === 'erase' && e.button === 0) {
    const s = sel();
    if (!s) return;
    s.undo.push(s.mask.slice());
    if (s.undo.length > 25) s.undo.shift();
    down.erasing = true;
    eraseAt(e);
  }
});
renderer.domElement.addEventListener('pointermove', (e) => {
  if (tool !== 'erase') return;
  const s = sel();
  const h = s && hitAt(e, [s.objKept]);
  brushMesh.visible = !!h;
  if (h) { brushMesh.position.copy(h.point); brushMesh.scale.setScalar(brush); }
  if (down?.erasing) eraseAt(e, h);
});
addEventListener('pointerup', (e) => {
  const d = down;
  down = null;
  if (!d) return;
  if (d.erasing) { afterMaskChange(sel()); return; }
  if (d.button !== 0 || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5 || e.target !== renderer.domElement) return;
  // the second click of a double-click doesn't place another point
  const now = performance.now();
  if (now - lastClick.t < 400 && Math.hypot(e.clientX - lastClick.x, e.clientY - lastClick.y) < 6) return;
  lastClick = { t: now, x: e.clientX, y: e.clientY };
  click(e);
});
let erasePending = false;
function eraseAt(e, h = null) {
  const s = sel();
  h = h || hitAt(e, [s.objKept]);
  if (!h) return;
  const c = rawOfHit(h), r2 = brush * brush;
  for (const i of s.keptIdx) {
    const dx = s.p[i * 3] - c[0], dy = s.p[i * 3 + 1] - c[1], dz = s.p[i * 3 + 2] - c[2];
    if (dx * dx + dy * dy + dz * dz < r2) s.mask[i] = 0;
  }
  if (!erasePending) { erasePending = true; requestAnimationFrame(() => { erasePending = false; rebuild(s); }); }
}

async function click(e) {
  const s = sel();
  if (tool === 'isolate' && s) {
    const h = hitAt(e, [s.objKept, s.objCut]);
    if (!h) return;
    const seed = rawOfHit(h);
    const r = await busy('Finding you in the scan…', () => call({ op: 'isolate', p: s.p, seed, floorY: s.floorY }));
    if (!r) return;
    let n = 0;
    for (let i = 0; i < r.mask.length; i++) n += r.mask[i];
    if (n < 1500) { flash('That picked up almost nothing. Click on your body (your chest is easiest).'); return; }
    s.undo.push(s.mask.slice());
    s.mask = r.mask;
    s.isolated = true;
    afterMaskChange(s);
    setTool(null);
    frame(view);
  } else if (tool === 'joint') {
    const a = anchor();
    const h = hitAt(e, [a.objKept]);
    if (!h) return;
    // the middle of the limb there: the centre of the anchor's points within 45 mm of the click
    const c = rawOfHit(h);
    let x = 0, y = 0, z = 0, n = 0;
    for (const i of a.keptIdx) {
      const dx = a.p[i * 3] - c[0], dy = a.p[i * 3 + 1] - c[1], dz = a.p[i * 3 + 2] - c[2];
      if (dx * dx + dy * dy + dz * dz < 2025) { x += a.p[i * 3]; y += a.p[i * 3 + 1]; z += a.p[i * 3 + 2]; n++; }
    }
    (a.jundo ??= []).push({ jfix: a.jfix ? { ...a.jfix } : null, sel: jointSel });
    a.jfix = { ...(a.jfix || {}), [jointSel]: n ? [x / n, y / n, z / n] : c };
    await skeletonOf(a);
    for (const x2 of scans) if (x2.limbs) x2.limbsStale = true;
    const k = JOINTS.findIndex(([j]) => j === jointSel);
    jointSel = JOINTS[(k + 1) % JOINTS.length][0];   // on to the next one
    toolBar(); drawJoints(); render();
  } else if (tool === 'pairs' && s) {
    const a = anchor();
    const h = hitAt(e, [a.objKept, s.objKept]);
    if (!h) return;
    let cur = pairs[pairs.length - 1];
    if (!cur || (cur.a && cur.b)) { cur = { a: null, b: null }; pairs.push(cur); }
    if (h.object.userData.scan === a) cur.a = at(a.T, rawOfHit(h));
    else cur.b = rawOfHit(h);
    drawPins();
    toolBar();
  }
}
/** Ctrl/Cmd+Z: the joint you last moved when moving joints, else the selected scan's last cut */
function undoLast() {
  if (tool === 'joint') return act('joints-undo');
  if (tool === 'pairs') return act('pairs-undo');
  if (sel()?.undo.length) return act('undo');
}
function afterMaskChange(s) {
  if (!s) return;
  s.dist = null;
  rebuild(s);
  if (s.id === anchorId) { normalizeAnchor(); s.skel = null; for (const x of scans) { x.dist = null; if (x.limbs) x.limbsStale = true; } drawJoints(); }
  combined = null;
  if (autoClean.on) scheduleAuto();
  render();
}

// pins for matched points
let pins = [];
function drawPins() {
  pins.forEach((p) => scene.remove(p));
  pins = [];
  if (tool !== 'pairs') return;
  const s = sel();
  pairs.forEach((pr, i) => {
    for (const [pt, cls] of [[pr.a, 'a'], [pr.b ? at(shownT(s), pr.b) : null, 'b']]) {
      if (!pt) continue;
      const el = document.createElement('div');
      el.className = `bm-pin ${cls}`;
      el.textContent = i + 1;
      const o = new CSS2DObject(el);
      o.position.fromArray(pt);
      const m = new THREE.Mesh(new THREE.SphereGeometry(9, 12, 8), new THREE.MeshBasicMaterial({ color: cls === 'a' ? tok('--ink') : tok('--scan-2'), depthTest: false }));
      m.renderOrder = 9;
      m.position.fromArray(pt);
      scene.add(o, m);
      pins.push(o, m);
    }
  });
}

// ---------------------------------------------------------------------------------------------------------------
// lining up
// ---------------------------------------------------------------------------------------------------------------
function sampleOf(s, cell, cap) {
  const m = keepMask(s);
  let idx = sampleIdx(s.p, m, cell);
  while (idx.length > cap) { cell *= 1.3; idx = sampleIdx(s.p, m, cell); }
  return pick(s.p, idx);
}
const anchorWorld = () => { const a = anchor(); return apply(a.T, sampleOf(a, 8, 60000)); };
function cleanEnough(s) {
  for (const x of [anchor(), s]) {
    if (roomy(x)) { flash(`Cut yourself out of “${x.name}” first: it still has the floor and the room in it.`); return false; }
  }
  return true;
}
/** a scan of one body part (not a whole body) */
const isPart = (s) => !!s.part && s.part !== 'body';
const partName = (s) => partInfo(s.part)?.name || 'Not chosen yet';
/** The anchor's points of one body part (world), from its skeleton: where a part scan is lined up. */
async function anchorPart(part) {
  const a = anchor();
  if (!a.skel && !(await skeletonOf(a))) return null;
  const idx = a.keptIdx;
  const pts = apply(a.T, pick(a.p, idx));
  const reg = partPoints(pts, Uint8Array.from(idx, (i) => a.skel.codes[i]), { ...a.skel.J, H: a.skel.H }, part);
  return pick(reg, sampleIdx(reg, null, 4));
}
async function align(s, how) {
  if (!cleanEnough(s)) return;
  if (!anchor()) { flash('Add a whole-body scan first: it is the anchor that the other scans go onto.'); return; }
  if (!s.part) { flash(`Choose what “${s.name}” shows first (step 1).`); return; }
  let r;
  if (isPart(s)) {
    // a hand, a foot, the head...: onto that part of the anchor, held any way (feet and legs: standing, so level)
    const dst = await anchorPart(s.part);
    if (!dst) return;
    if (dst.length / 3 < 150) { flash(`The anchor shows too little of the ${partName(s).toLowerCase()} to line this up on. Check the anchor's joints (step 4 on the anchor), or match points by hand.`); return; }
    const src = sampleOf(s, 5, 4000);
    const level = /^(foot|leg)/.test(s.part) && !allowTilt;
    r = await busy(how === 'auto' ? `Lining up on the ${partName(s).toLowerCase()} (trying ${level ? 12 : 72} ways round, a few seconds)…` : 'Refining…',
      () => call(how === 'auto' ? { op: 'place', src, dst, upright: level } : { op: 'align', src, dst, T: s.T, upright: false, keep: 0.9 }));
    if (!r) return;
    s.T = r.T;
    s.aligned = true;
    s.limbs = null;
    s.fit = { rms: r.rms, inliers: r.inliers };
    await afterAlign(s);
    return;
  }
  const src = sampleOf(s, 14, 12000), dst = anchorWorld();
  const msg = { op: 'align', src, dst, upright: !allowTilt, srcFloor: s.floorY };
  r = await busy(how === 'auto' ? 'Lining up (trying 12 turns)…' : 'Refining…',
    () => call(how === 'auto' ? { ...msg, auto: true } : { ...msg, T: s.T }));
  if (!r) return;
  s.T = r.T;
  s.aligned = true;
  s.limbs = null;
  s.fit = { rms: r.rms, inliers: r.inliers };
  await afterAlign(s, dst);
}
async function afterAlign(s, dst = anchorWorld()) {
  await fitColours(s, dst);
  if (colour !== 'fit') { colour = 'fit'; document.querySelectorAll('#colour button').forEach((x) => x.setAttribute('aria-pressed', x.dataset.c === 'fit')); }
  combined = null;
  rebuild(s);
  placeAll();
  recolour();
  frame(view);
  if (autoClean.on) scheduleAuto();
  render();
}
async function fitColours(s, dst = anchorWorld()) {
  const idx = Uint32Array.from(s.keptIdx.filter((_, k) => k % Math.max(1, Math.round(s.keptIdx.length / 150000)) === 0));
  const use = idx.length === s.keptIdx.length ? s.keptIdx : idx;
  const r = await call({ op: 'dist', p: worldOf(s, use), T: IDENTITY(), dst });
  s.dist = new Float32Array(s.mask.length).fill(NaN);
  use.forEach((i, k) => { s.dist[i] = r.d[k]; });
  let near = 0;
  for (const d of r.d) if (d <= 15) near++;
  s.fit = { ...(s.fit || {}), near: near / r.d.length };
  // per part: how much of each limb is within 15 mm now
  if (s.limbs) {
    const per = {};
    use.forEach((i, k) => { const c = s.limbs.codes[i]; per[c] ??= [0, 0]; per[c][1]++; if (r.d[k] <= 15) per[c][0]++; });
    s.fit.parts = per;
  }
}
async function alignFromPairs(s) {
  const done = pairs.filter((p) => p.a && p.b);
  if (done.length < 3) return;
  // a part scan can be held any way, so its pairs may tilt it (3 spread-out pairs fix a full turn)
  s.T = solvePairs(Float32Array.from(done.flatMap((p) => p.b)), Float32Array.from(done.flatMap((p) => p.a)), !allowTilt && !isPart(s));
  s.aligned = true;
  setTool(null);
  await align(s, 'refine');
}

// ---------------------------------------------------------------------------------------------------------------
// noise
// ---------------------------------------------------------------------------------------------------------------
const usableScans = () => scans.filter((x) => !x.hidden && !roomy(x) && (x.id === anchorId || x.aligned));
const noiseLimitOf = (id) => noiseLimit(noise.scores.get(id) || [], noise.alpha);
function noiseCount() {
  let n = 0;
  for (const [id, sc] of noise.scores) {
    const x = scans.find((y) => y.id === id), lim = noiseLimitOf(id);
    if (x) for (const i of x.keptIdx) if (sc[i] > lim) n++;
  }
  return n;
}
function noiseText() {
  const n = noiseCount();
  const total = [...noise.scores.keys()].reduce((a, id) => a + (scans.find((x) => x.id === id)?.keptIdx.length || 0), 0);
  return `<b>${n.toLocaleString()}</b> point${n === 1 ? '' : 's'} marked (${total ? ((n / total) * 100).toFixed(1) : 0} %). Lower strictness marks more.`;
}
/** score the selected scan (or all lined-up scans together) for the noise tool */
async function findNoise() {
  const list = noise.scope === 'all' ? usableScans() : [sel()].filter(Boolean);
  noise.scores.clear();
  toolBar();
  const idx = list.map((x) => x.keptIdx);
  const r = await busy('Finding noise…', () => call({ op: 'noise', k: noise.k, shared: noise.scope === 'all', sets: list.map((x, j) => worldOf(x, idx[j])) }));
  if (!r || tool !== 'noise') return;
  list.forEach((x, j) => noise.scores.set(x.id, expand(x, idx[j], r.scores[j], Float32Array, NaN)));
  recolour();
  toolBar();
}
/** the automatic cleaning: score every lined-up scan against all of them, leave out what's over the limit */
function scheduleAuto() {
  clearTimeout(autoClean.pending);
  autoClean.pending = setTimeout(runAuto, 300);
}
async function runAuto() {
  const list = usableScans();
  if (!autoClean.on || !list.length) {
    let changed = false;
    for (const x of scans) if (x.auto) { x.auto = null; x.autoScores = null; changed = true; rebuild(x); }
    if (changed) { combined = null; render(); }
    return;
  }
  const idx = list.map(maskIdx);   // judge your whole cut-out, not what an earlier pass left out
  const r = await call({ op: 'noise', k: noise.k, shared: true, sets: list.map((x, j) => worldOf(x, idx[j])) }).catch(() => null);
  if (!r || !autoClean.on) return;
  list.forEach((x, j) => { x.autoScores = expand(x, idx[j], r.scores[j], Float32Array, NaN); });
  for (const x of scans) if (!list.includes(x)) { x.auto = null; x.autoScores = null; }
  applyAuto();
}
function applyAuto() {
  for (const x of scans) {
    if (!x.autoScores) continue;
    const lim = noiseLimit(x.autoScores, autoClean.alpha);
    x.auto = Uint8Array.from(x.autoScores, (v) => (v > lim ? 1 : 0));
    rebuild(x);
  }
  combined = null;
  render();
}
const autoCount = () => scans.reduce((a, x) => { if (x.auto) for (let i = 0; i < x.auto.length; i++) if (x.auto[i] && x.mask[i]) a++; return a; }, 0);
$('#auto-clean').addEventListener('change', (e) => { autoClean.on = e.target.checked; $('#auto-alpha').disabled = !autoClean.on; runAuto(); });
$('#auto-alpha').addEventListener('input', (e) => {
  autoClean.alpha = +e.target.value;
  $('#auto-alpha-v').textContent = `${autoClean.alpha.toFixed(1)} σ`;
  clearTimeout(autoClean.slide);
  autoClean.slide = setTimeout(applyAuto, 120);
});

// ---------------------------------------------------------------------------------------------------------------
// arms and legs
// ---------------------------------------------------------------------------------------------------------------
const anchorFix = (a) => (a.jfix ? Object.fromEntries(Object.entries(a.jfix).map(([k, v]) => [k, at(a.T, v)])) : null);
/** The anchor's joints and parts (from its landmarks, with any corrections). */
async function skeletonOf(a) {
  if (!a || roomy(a)) return null;
  const ia = a.keptIdx;
  const r = await busy('Finding the joints…', () => call({ op: 'limbs', anchor: { p: apply(a.T, pick(a.p, ia)), fix: anchorFix(a) } }));
  if (!r) return null;
  a.skel = { J: r.anchor.J, H: r.anchor.H, codes: expand(a, ia, r.anchor.codes, Uint8Array, 0) };
  if (colour === 'parts') rebuild(a);
  drawJoints();
  return a.skel;
}
async function runLimbs(s) {
  const a = anchor();
  // an arm or leg scan bends only that limb; a whole body the ticked ones
  const which = LIMBS[s.part] ? [s.part] : [...(limbChoice.arms ? ['armL', 'armR'] : []), ...(limbChoice.legs ? ['legL', 'legR'] : [])];
  if (!which.length) { flash('Tick arms, legs or both.'); return; }
  if (!cleanEnough(s)) return;
  const was = s.limbs;
  s.limbs = null;   // fit from the scan's own pose
  const ia = a.keptIdx, is = s.keptIdx;
  const r = await busy('Lining up arms and legs…', () => call({ op: 'limbs', limbs: which,
    anchor: { p: apply(a.T, pick(a.p, ia)), fix: anchorFix(a) }, src: { p: apply(s.T, pick(s.p, is)) } }));
  if (!r) { s.limbs = was; return; }
  a.skel = { J: r.anchor.J, H: r.anchor.H, codes: expand(a, ia, r.anchor.codes, Uint8Array, 0) };
  s.limbs = { codes: expand(s, is, r.src.codes, Uint8Array, 0), w: expand(s, is, r.src.w, Float32Array, 1), T: r.src.T, report: r.src.report };
  s.limbsStale = false;
  rebuild(s);
  rebuild(a);
  await fitColours(s);
  if (colour !== 'fit' && colour !== 'parts') setColour('fit'); else recolour();
  combined = null;
  drawJoints();
  if (autoClean.on) scheduleAuto();
  render();
}
function setColour(c) {
  colour = c;
  document.querySelectorAll('#colour button').forEach((x) => x.setAttribute('aria-pressed', x.dataset.c === c));
  recolour();
}

const LIMB_PARTS = { armL: [1, 2], armR: [3, 4], legL: [5, 6], legR: [7, 8] };
function limbStep(s) {
  const a = anchor();
  const jointsRow = `<div class="row"><label class="muted"><input type="checkbox" id="show-joints"${showJoints ? ' checked' : ''}> Show the anchor's joints</label>
      <button type="button" data-act="joint" aria-pressed="${tool === 'joint'}">Move joints</button></div>`;
  if (s.id === anchorId) {
    return `<section class="bm-step"><h3><span class="n${a.skel ? ' done' : ''}">4</span>Joints</h3>
      <p>Arms and legs of the other scans turn about the anchor's shoulders, elbows, hips and knees, and scans of one
        part (a hand, a foot) are lined up on that part around these joints. They're found automatically; check them,
        and move any that are off.</p>${jointsRow}</section>`;
  }
  if (!s.aligned) return '';
  const oneLimb = LIMBS[s.part];
  if (isPart(s) && !oneLimb) {
    return `<section class="bm-step"><h3><span class="n done">4</span>Pose</h3>
      <p>A scan of the ${esc(partName(s).toLowerCase())} is lined up as one piece. If it's held differently than in the
        anchor (a fist vs an open hand), the combination takes its shape from this scan there.</p>${jointsRow}</section>`;
  }
  const rep = s.limbs?.report;
  const pct = (codes) => {
    const per = s.fit?.parts;
    if (!per) return '';
    let a2 = 0, b = 0;
    for (const c of codes) if (per[c]) { a2 += per[c][0]; b += per[c][1]; }
    return b ? ` · <b>${Math.round((a2 / b) * 100)} %</b> within 15 mm` : '';
  };
  const lines = rep ? Object.entries(rep).map(([k, r]) => `<li><b>${LIMBS[k].name}</b>: ${r.skipped ? esc(r.skipped)
    : `turned ${Math.round(r.turn)}° at the ${k.startsWith('arm') ? 'shoulder' : 'hip'}, ${Math.round(r.bend)}° at the ${k.startsWith('arm') ? 'elbow' : 'knee'}${pct(LIMB_PARTS[k])}`}</li>`).join('') : '';
  return `<section class="bm-step"><h3><span class="n${s.limbs ? ' done' : ''}">4</span>Line up arms and legs</h3>
      <p>For scans in different poses (arms down in one, out in the other): each limb is turned at its joints to match
        the anchor's pose, so the combination has one pair of arms, not two.</p>
      ${s.limbsStale ? '<p class="warn">The anchor changed (joints or cut-out) since: line up the limbs again.</p>' : ''}
      ${oneLimb ? `<p class="muted">This scan shows the ${esc(oneLimb.name.toLowerCase())}: only it is bent.</p>`
        : `<div class="row"><label><input type="checkbox" id="limb-arms"${limbChoice.arms ? ' checked' : ''}> Arms</label>
        <label><input type="checkbox" id="limb-legs"${limbChoice.legs ? ' checked' : ''}> Legs</label></div>`}
      <div class="row"><button type="button" data-act="limbs">${s.limbs ? 'Line up limbs again' : 'Line up limbs'}</button>
        <button type="button" data-act="limbs-undo"${s.limbs ? '' : ' disabled'}>Straighten back</button></div>
      ${lines ? `<ul class="bm-limbs">${lines}</ul>` : ''}
      ${jointsRow}
    </section>`;
}

// the anchor's skeleton in the view: joints as dots, bones as lines, the selected joint (when moving) highlighted
let jointObjs = [];
function drawJoints() {
  jointObjs.forEach((o) => { scene.remove(o); o.geometry?.dispose?.(); });
  jointObjs = [];
  const a = anchor();
  if (!a?.skel || !(showJoints || tool === 'joint')) return;
  const J = a.skel.J;
  const ink = new THREE.Color(tok('--ink')), hot = new THREE.Color(tok('--hot'));
  const lineMat = new THREE.LineBasicMaterial({ color: ink, depthTest: false, transparent: true, opacity: 0.7 });
  const chains = [['shoulderL', 'elbowL', 'wristL', 'handL'], ['shoulderR', 'elbowR', 'wristR', 'handR'], ['shoulderL', 'shoulderR'],
    ['hipL', 'kneeL', 'ankleL'], ['hipR', 'kneeR', 'ankleR'], ['hipL', 'hipR']];
  for (const ch of chains) {
    const g = new THREE.BufferGeometry().setFromPoints(ch.map((k) => new THREE.Vector3(...J[k])));
    const l = new THREE.Line(g, lineMat);
    l.renderOrder = 8;
    jointObjs.push(l);
  }
  for (const [k, name] of JOINTS) {
    const on = tool === 'joint' && k === jointSel;
    const m = new THREE.Mesh(new THREE.SphereGeometry(on ? 16 : 11, 16, 10), new THREE.MeshBasicMaterial({ color: on ? hot : ink, depthTest: false }));
    m.renderOrder = 9;
    m.position.fromArray(J[k]);
    jointObjs.push(m);
    if (tool === 'joint') {
      const el = document.createElement('div');
      el.className = `bm-jl${on ? ' on' : ''}`;
      el.textContent = name;
      const o = new CSS2DObject(el);
      o.position.fromArray(J[k]);
      jointObjs.push(o);
    }
  }
  jointObjs.forEach((o) => scene.add(o));
}

// ---------------------------------------------------------------------------------------------------------------
// tools and the panels
// ---------------------------------------------------------------------------------------------------------------
function setTool(t) {
  tool = t;
  if (t === 'pairs') pairs = [];
  if (t !== 'noise') noise.scores.clear();
  if (t === 'noise') { if (noise.scope === 'all' && usableScans().length < 2) noise.scope = 'scan'; setTimeout(findNoise); }
  Object.assign(controls.mouseButtons, BUTTONS, t === 'erase' ? { LEFT: null, RIGHT: THREE.MOUSE.ROTATE } : {});
  hint();
  brushMesh.visible = false;
  stage.classList.toggle('erase', t === 'erase');
  stage.classList.toggle('click', t === 'isolate' || t === 'pairs' || t === 'joint');
  if (t === 'joint' && !anchor()?.skel) skeletonOf(anchor()).then(() => { drawJoints(); render(); });
  if (t === 'isolate') $('#showcut').checked = true;
  if (t === 'pairs' && colour !== 'photo') { colour = 'photo'; document.querySelectorAll('#colour button').forEach((x) => x.setAttribute('aria-pressed', x.dataset.c === 'photo')); recolour(); }
  scans.forEach(rebuild);   // limbs are drawn straight while matching points
  drawJoints();
  if (t === 'pairs') frame(view);
  toolBar();
  render();
}
function toolBar(msg = null) {
  const el = $('#tool');
  const s = sel();
  let html = '';
  if (msg) html = `<p>${esc(msg)}</p><div class="row"><button type="button" data-act="dismiss">OK</button></div>`;
  else if (tool === 'isolate') {
    html = `<b>Click on yourself</b><p>Everything touching your body (above the floor) is kept; the room is cut away.
      ${s.floorY != null ? 'The floor was found.' : 'No floor in this scan.'}</p>
      <div class="row"><button type="button" data-act="tool-off">Cancel</button></div>`;
  } else if (tool === 'erase') {
    html = `<b>Erase</b><p>Drag over what doesn't belong (a bit of floor, a chair, an arm you'll take from another scan).
      Right-drag turns, scroll zooms.</p>
      <div class="row"><label class="bm-range">Brush <input type="range" id="brush" min="15" max="200" step="5" value="${brush}"> <span>${brush} mm</span></label>
      <button type="button" data-act="undo"${s.undo.length ? '' : ' disabled'}>Undo</button><button type="button" data-act="tool-off">Done</button></div>`;
  } else if (tool === 'joint') {
    const name = JOINTS.find(([j]) => j === jointSel)[1];
    html = `<b>Move the anchor's joints</b><p>Pick a joint, then click on the anchor where it is: the outside of the joint is
      fine, it's moved to the middle of the limb there. These are the pivots the limbs turn about.</p>
      <div class="chips bm-joints">${JOINTS.map(([j, n]) => `<button type="button" class="chip" data-joint="${j}" aria-pressed="${j === jointSel}">${n}${anchor()?.jfix?.[j] ? ' ✓' : ''}</button>`).join('')}</div>
      <p>Next: <b>${name}</b>.</p>
      <div class="row"><button type="button" data-act="joints-undo"${anchor()?.jundo?.length ? '' : ' disabled'} title="Ctrl+Z">Undo</button>
        <button type="button" data-act="joints-reset"${anchor()?.jfix ? '' : ' disabled'}>Back to the found joints</button><button type="button" data-act="tool-off">Done</button></div>`;
  } else if (tool === 'noise') {
    const usable = usableScans();
    const n = noiseCount();
    html = `<b>Remove noise</b><p>Points much farther from their ${noise.k} nearest neighbours than usual are marked red: more
      than <b class="n-alpha">${noise.alpha.toFixed(1)}</b> standard deviations above the average distance. With all scans, each point is judged
      against every lined-up scan, so what several scans show is kept and a stray point in one is not.</p>
      <div class="row"><div class="seg" role="group" aria-label="Judge against">
        <button type="button" data-noise-scope="scan" aria-pressed="${noise.scope === 'scan'}">This scan</button><button type="button" data-noise-scope="all" aria-pressed="${noise.scope === 'all'}"${usable.length > 1 ? '' : ' disabled title="Line up a second scan first"'}>All lined-up scans</button></div>
        <label class="bm-range">Strictness <input type="range" id="noise-alpha" min="0.5" max="4" step="0.1" value="${noise.alpha}"> <span>${noise.alpha.toFixed(1)} σ</span></label></div>
      <p class="bm-count">${noise.scores.size ? noiseText() : 'Finding noise…'}</p>
      <div class="row"><button type="button" data-act="noise-go"${n ? '' : ' disabled'}>Remove them</button><button type="button" data-act="tool-off">Cancel</button></div>`;
  } else if (tool === 'pairs') {
    const done = pairs.filter((p) => p.a && p.b).length;
    const cur = pairs[pairs.length - 1];
    const next = !cur || (cur.a && cur.b) ? `point ${pairs.length + 1}` : cur.a ? `point ${pairs.length} on “${esc(s.name)}”` : `point ${pairs.length} on the anchor`;
    html = `<b>Match points</b><p>Click the same spot on the anchor (left) and on “${esc(s.name)}” (right): a knuckle, the
      tip of your nose, a kneecap, a mole. 3 or more, spread out. Next: ${next}.</p>
      <div class="row"><button type="button" data-act="pairs-go"${done >= 3 ? '' : ' disabled'}>Line up from ${done} pair${done === 1 ? '' : 's'}</button>
      <button type="button" data-act="pairs-undo"${pairs.length ? '' : ' disabled'}>Undo point</button><button type="button" data-act="tool-off">Cancel</button></div>`;
  }
  el.hidden = !html;
  el.innerHTML = html;
  el.classList.toggle('msg', !!msg);
}
function flash(msg) { toolBar(msg); }
$('#tool').addEventListener('input', (e) => {
  if (e.target.id === 'brush') { brush = +e.target.value; e.target.nextElementSibling.textContent = `${brush} mm`; }
  if (e.target.id === 'noise-alpha') {
    noise.alpha = +e.target.value;
    e.target.nextElementSibling.textContent = `${noise.alpha.toFixed(1)} σ`;
    recolour();
    const c = $('#tool .bm-count'); if (c && noise.scores.size) c.innerHTML = noiseText();
    const al = $('#tool .n-alpha'); if (al) al.textContent = noise.alpha.toFixed(1);
    const go = $('#tool [data-act=noise-go]'); if (go) go.disabled = !noiseCount();
  }
});
$('#tool').addEventListener('click', (e) => {
  const j = e.target.closest('[data-joint]');
  if (j) { jointSel = j.dataset.joint; toolBar(); drawJoints(); return; }
  const ns = e.target.closest('[data-noise-scope]');
  if (ns && !ns.disabled) { noise.scope = ns.dataset.noiseScope; findNoise(); return; }
  act(e.target.closest('[data-act]')?.dataset.act);
});
$('#steps').addEventListener('click', (e) => act(e.target.closest('[data-act]')?.dataset.act));
$('#steps').addEventListener('change', (e) => {
  if (e.target.id === 'scan-part') return setPart(sel(), e.target.value);
  if (e.target.id === 'scan-units') return setUnits(sel(), +e.target.value);
  if (e.target.id === 'tilt') allowTilt = e.target.checked;
  if (e.target.id === 'limb-arms') limbChoice.arms = e.target.checked;
  if (e.target.id === 'limb-legs') limbChoice.legs = e.target.checked;
  if (e.target.id === 'show-joints') { showJoints = e.target.checked; if (showJoints && !anchor()?.skel) skeletonOf(anchor()).then(drawJoints); drawJoints(); }
});
$('#scans').addEventListener('click', (e) => {
  const li = e.target.closest('[data-id]');
  if (!li) return;
  const s = scans.find((x) => x.id === +li.dataset.id);
  const b = e.target.closest('[data-act]');
  if (b?.dataset.act === 'hide') { s.hidden = !s.hidden; place(s); render(); return; }
  if (b?.dataset.act === 'remove') {
    if (!confirm(`Remove “${s.name}” from the model?`)) return;
    for (const o of [s.objKept, s.objCut]) { scene.remove(o); o.geometry.dispose(); }
    scans.splice(scans.indexOf(s), 1);
    if (anchorId === s.id) {
      anchorId = scans.find((x) => x.part === 'body')?.id ?? null;   // the next whole-body scan
      for (const x of scans) { x.limbs = null; x.skel = null; x.jfix = null; }
      if (anchor()) { anchor().aligned = false; normalizeAnchor(); }
      scans.forEach(rebuild);
      drawJoints();
    }
    if (selId === s.id) selId = anchorId;
    combined = null; measured = null;
    if (autoClean.on) scheduleAuto();
    setTool(null); placeAll(); render();
    return;
  }
  if (selId !== s.id) { selId = s.id; setTool(null); }
});

async function act(a) {
  const s = sel();
  if (!a) return;
  if (a === 'dismiss') return toolBar();
  if (a === 'tool-off') return setTool(null);
  if (a === 'isolate' || a === 'erase' || a === 'pairs' || a === 'noise') return setTool(tool === a ? null : a);
  if (a === 'noise-go') {
    for (const [id, sc] of noise.scores) {
      const x = scans.find((y) => y.id === id);
      if (!x) continue;
      const lim = noiseLimitOf(id);
      x.undo.push(x.mask.slice());
      for (let i = 0; i < sc.length; i++) if (sc[i] > lim) x.mask[i] = 0;
      x.isolated = true;
      afterMaskChange(x);
    }
    setTool(null);
    return;
  }
  if (a === 'undo' && s?.undo.length) { s.mask = s.undo.pop(); s.isolated = s.mask.some((v) => !v); afterMaskChange(s); toolBar(); return; }
  if (a === 'keep-all') { s.undo.push(s.mask.slice()); s.mask.fill(1); s.isolated = false; afterMaskChange(s); return; }
  if (a === 'flip') {
    for (let i = 0; i < s.p.length; i += 3) { s.p[i + 1] = -s.p[i + 1]; s.p[i + 2] = -s.p[i + 2]; }
    s.floorY = findFloor(s.p);
    s.aligned = false;
    s.limbs = null;
    afterMaskChange(s);
    frame(view);
    return;
  }
  if (a === 'auto') return align(s, 'auto');
  if (a === 'limbs') return runLimbs(s);
  if (a === 'limbs-undo') { s.limbs = null; s.limbsStale = false; rebuild(s); await fitColours(s); recolour(); render(); return; }
  if (a === 'joint') return setTool(tool === 'joint' ? null : 'joint');
  if (a === 'joints-undo') {
    const an = anchor(), last = an?.jundo?.pop();
    if (!last) return;
    an.jfix = last.jfix;
    jointSel = last.sel;
    await skeletonOf(an);
    for (const x of scans) if (x.limbs) x.limbsStale = true;
    toolBar(); drawJoints(); render();
    return;
  }
  if (a === 'joints-reset') { const an = anchor(); (an.jundo ??= []).push({ jfix: an.jfix ? { ...an.jfix } : null, sel: jointSel }); an.jfix = null; await skeletonOf(an); for (const x of scans) if (x.limbs) x.limbsStale = true; toolBar(); render(); return; }
  if (a === 'refine') return align(s, 'refine');
  if (a === 'turn') {
    const box = worldBox(s), c = box.getCenter(new THREE.Vector3());
    s.T = compose(yawT(180, [c.x, 0, c.z]), s.T);
    return align(s, 'refine');
  }
  if (a === 'pairs-undo') {
    const cur = pairs[pairs.length - 1];
    if (cur?.b) cur.b = null; else if (cur?.a) pairs.pop();
    if (pairs.length && !pairs[pairs.length - 1].a && !pairs[pairs.length - 1].b) pairs.pop();
    drawPins(); toolBar(); return;
  }
  if (a === 'pairs-go') return alignFromPairs(s);
  if (a === 'make-anchor' && s?.part === 'body') {
    for (const x of scans) { x.limbs = null; x.skel = null; x.jfix = null; x.jundo = null; }
    anchorId = s.id;
    s.aligned = false;
    for (const x of scans) { x.dist = null; x.fit = x.id === s.id ? null : x.fit; }
    normalizeAnchor();
    scans.forEach(rebuild);
    drawJoints();
    setTool(null);
    if (autoClean.on) scheduleAuto();
    recolour(); frame(view); render();
  }
}

/** the kept points' longest side, e.g. "0.28 m across" (a check on the units) */
function sizeText(s) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  const step = Math.max(1, Math.floor(s.mask.length / 50000));
  for (let i = 0; i < s.mask.length; i += step) {
    if (!s.mask[i]) continue;
    for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], s.p[i * 3 + k]); hi[k] = Math.max(hi[k], s.p[i * 3 + k]); }
  }
  const big = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
  return Number.isFinite(big) ? `${(big / 1000).toFixed(2)} m across` : 'unknown';
}
/** what the scan shows; a whole body becomes the anchor when there's none yet */
function setPart(s, part) {
  if (!s || s.id === anchorId) return;
  s.part = part || null;
  s.partChosen = true;
  s.aligned = false; s.limbs = null; s.dist = null; s.fit = null;   // lined up as something else: do it again
  if (s.part === 'body' && !anchor()) {
    anchorId = s.id;
    normalizeAnchor();
  }
  combined = null;
  scans.forEach(rebuild);
  placeAll(); drawJoints(); frame(view); render();
}
/** the file's units, when the guess from the size was wrong (a foot in mm, a hand in cm): rescale the points */
function setUnits(s, scale) {
  if (!s || !scale || scale === s.scale) return;
  const f = scale / s.scale;
  for (let i = 0; i < s.p.length; i++) s.p[i] *= f;
  // loaded at the wrong size, it was thinned at the wrong spacing: thin again at the spacing for its real size (a hand
  // read 10× too big is far denser than needed). The cut-out starts over, since the points change.
  const cell = loadCell(s.p);
  const idx = sampleIdx(s.p, null, cell);
  if (idx.length < s.p.length / 3) {
    s.p = pick(s.p, idx);
    if (s.c) s.c = Uint8Array.from(pick(s.c, idx));
    s.mask = new Uint8Array(idx.length).fill(1);
    s.undo = []; s.isolated = false; s.auto = null; s.autoScores = null;
  }
  s.cell = cell;
  s.scale = scale;
  s.units = { 1000: 'metres', 10: 'centimetres', 1: 'millimetres' }[scale];
  s.floorY = findFloor(s.p);
  s.aligned = false; s.limbs = null; s.dist = null; s.fit = null;
  // a hand in mm read as cm looked 2 m tall, like a whole body: guess again unless you chose what it shows
  if (!s.partChosen) s.part = guessPart(s.p);
  if (s.id === anchorId) {   // everything was lined up to the old size (or to a scan that isn't a whole body after all)
    s.skel = null; s.jfix = null; s.jundo = null;
    for (const x of scans) if (x.id !== s.id) { x.aligned = false; x.limbs = null; x.dist = null; x.fit = null; }
    if (s.part !== 'body') {
      const next = scans.find((x) => x.id !== s.id && x.part === 'body');
      anchorId = next?.id ?? null;
      if (next) next.aligned = false;
    }
    normalizeAnchor();
  }
  combined = null;
  scans.forEach(rebuild);
  placeAll(); drawJoints(); frame(view); render();
}
function status(s) {
  if (s.id === anchorId) return `<b>Anchor</b>${roomy(s) ? ' · room not cut away yet' : ''}`;
  if (!s.part) return '<b>What does it show?</b> Choose in step 1';
  const what = isPart(s) ? `${esc(partName(s))} · ` : '';
  if (roomy(s)) return `${what}Room not cut away yet`;
  if (!anchor()) return `${what}Waiting for a whole-body scan to go onto`;
  if (!s.aligned) return `${what}Not lined up yet`;
  if (isPart(s) && !s.limbs) { const f = s.fit || {}; return `${what}Lined up · ${f.near != null ? `<b>${Math.round(f.near * 100)} %</b> within 15 mm` : `typical gap ${mm(f.rms)} mm`}`; }
  const f = s.fit || {};
  if (s.limbs) return `Lined up, limbs too${s.limbsStale ? ' (joints moved since)' : ''} · ${f.near != null ? `<b>${Math.round(f.near * 100)} %</b> within 15 mm` : ''}`;
  return `Lined up · ${f.near != null ? `<b>${Math.round(f.near * 100)} %</b> within 15 mm` : `typical gap ${mm(f.rms)} mm`}`;
}

function render() {
  $('#empty').hidden = scans.length > 0;
  $('#scans').innerHTML = scans.map((s) => `<li class="bm-scan${s.id === selId ? ' sel' : ''}${s.hidden ? ' off' : ''}" data-id="${s.id}">
      <span class="sw" style="background:${tintOf(s)}"></span>
      <span class="nm" title="${esc(s.name)}">${esc(s.name)}</span>
      <span class="acts"><button type="button" data-act="hide" title="Show or hide">${s.hidden ? 'Show' : 'Hide'}</button><button type="button" data-act="remove" title="Remove" aria-label="Remove ${esc(s.name)}">×</button></span>
      <span class="st">${status(s)} · ${(keptCount(s) / 1000).toFixed(0)}k points</span></li>`).join('');
  const s = sel();
  const steps = $('#steps');
  if (!s) { steps.innerHTML = ''; } else {
    const isA = s.id === anchorId;
    const cutDone = !roomy(s);
    const partOpts = SCAN_PARTS.map((p) => `<option value="${p.key}"${s.part === p.key ? ' selected' : ''}>${p.name}</option>`).join('');
    const unitOpts = [[1000, 'metres'], [10, 'centimetres'], [1, 'millimetres']]
      .map(([v, n]) => `<option value="${v}"${s.scale === v ? ' selected' : ''}>${n}</option>`).join('');
    steps.innerHTML = `
      <section class="bm-step">
        <h3><span class="n${s.part ? ' done' : ''}">1</span>What's in this scan?</h3>
        <div class="row bm-what">
          <label>Shows <select id="scan-part"${isA ? ' disabled title="The anchor is a whole body. To change it, make another whole-body scan the anchor."' : ''}>
            ${s.part ? '' : '<option value="" selected>Choose…</option>'}${partOpts}</select></label>
          <label>Units <select id="scan-units">${unitOpts}</select></label>
        </div>
        <p class="muted">${isPart(s)
          ? `Lined up on the ${esc(partName(s).toLowerCase())} of the anchor; in the combination it replaces the anchor's points there. Size ${sizeText(s)}.`
          : `Size ${sizeText(s)}: check it's about right (a foot ~0.25-0.3 m, a hand ~0.2 m); if not, change the units.`}</p>
      </section>
      <section class="bm-step">
        <h3><span class="n${cutDone ? ' done' : ''}">2</span>Cut out yourself</h3>
        <p>${s.floorY != null ? 'This scan has the floor and the room in it.' : 'No floor in this scan: it may already be just you.'}
          ${s.isolated ? `Kept ${(keptCount(s) / 1000).toFixed(0)}k of ${(s.mask.length / 1000).toFixed(0)}k points.` : ''}</p>
        <div class="row">
          <button type="button" data-act="isolate" aria-pressed="${tool === 'isolate'}">Click on yourself</button>
          <button type="button" data-act="erase" aria-pressed="${tool === 'erase'}">Erase</button>
          <button type="button" data-act="noise" aria-pressed="${tool === 'noise'}">Remove noise</button>
          <button type="button" data-act="undo"${s.undo.length ? '' : ' disabled'}>Undo</button>
        </div>
        <div class="row"><button type="button" data-act="keep-all">Keep everything</button><button type="button" data-act="flip">Upside down? Flip</button></div>
      </section>
      <section class="bm-step">
        <h3><span class="n${isA || s.aligned ? ' done' : ''}">3</span>Line up</h3>
        ${isA ? `<p>This is the anchor: the other scans are moved onto it. Use your best full-body scan.</p>`
          : `<p>${s.aligned ? `<span class="ok">Lined up.</span> Typical gap ${mm(s.fit?.rms)} mm on the closest 70 % of points; ${s.fit?.near != null ? `${Math.round(s.fit.near * 100)} % within 15 mm.` : ''}
               Red in <b>Fit</b> colours means the scans disagree there.` : 'Move this scan onto the anchor.'}</p>
             ${!anchor() ? '<p class="warn">Add a whole-body scan first: it becomes the anchor that the parts go onto.</p>'
               : roomy(anchor()) ? '<p class="warn">Cut yourself out of the anchor first.</p>' : ''}
             <div class="row">
               <button type="button" data-act="auto">${s.aligned ? 'Line up again' : 'Line up automatically'}</button>
               <button type="button" data-act="pairs" aria-pressed="${tool === 'pairs'}">Match points by hand</button>
             </div>
             <div class="row">
               <button type="button" data-act="refine"${s.aligned ? '' : ' disabled'}>Refine</button>
               <button type="button" data-act="turn"${s.aligned ? '' : ' disabled'}>Turn 180°</button>
               <label class="muted"><input type="checkbox" id="tilt"${allowTilt ? ' checked' : ''}> Allow tilting</label>
             </div>
             ${s.part === 'body' ? '<div class="row"><button type="button" data-act="make-anchor">Make this the anchor</button></div>' : ''}`}
      </section>
      ${limbStep(s)}`;
  }
  const usable = scans.filter((x) => !x.hidden && (x.id === anchorId || x.aligned));
  $('#sum').innerHTML = !scans.length ? 'Add a scan to begin.'
    : `${usable.length} of ${scans.length} scan${scans.length === 1 ? '' : 's'} in the model (the anchor and the scans lined up with it, unless hidden).`;
  $('#auto-sum').textContent = autoClean.on ? `${autoCount().toLocaleString()} noise points left out (shown with what's cut away).` : '';
  const ready = usable.length > 0 && !usable.some(roomy);
  $('#measure').disabled = !ready;
  $('#download').disabled = !ready;
  $('#save').disabled = !ready;
  drawMeasured();
  legend();
}

// ---------------------------------------------------------------------------------------------------------------
// combining, measuring, saving
// ---------------------------------------------------------------------------------------------------------------
const inModel = (x) => !x.hidden && (x.id === anchorId || x.aligned);
/**
 * The anchor and the lined-up scans as one cloud (world mm), detail first: past the edge of a scan of one part (a
 * hand, a foot), the whole-body scans' points of that part are left out, so the hand isn't drawn twice, and nothing is
 * taken on the body side of its edge, so no gap opens at the wrist (mergeClouds). Whole bodies are thinned to `cell`
 * mm, arm/leg/torso scans to 3, hand/foot/head scans to 2. Call ensureSkeleton() first when there are part scans (the
 * part regions come from the anchor's joints).
 */
function combine(cell = 5) {
  const parts = scans.filter(inModel);
  const sk = anchor()?.skel, J = sk && { ...sk.J, H: sk.H };   // the joints and the height (the part regions scale with it)
  const cells = [cell, Math.min(cell, 3), Math.min(cell, 2)];
  const items = parts.map((s) => {
    const rank = s.id === anchorId ? 0 : partInfo(s.part)?.rank ?? 0;
    // which part each point is: the anchor's from its skeleton, another scan's once its limbs are lined up
    const codes = s.id === anchorId ? sk?.codes : s.limbs?.codes;
    return { p: worldOf(s, s.keptIdx), c: s.c ? pick(s.c, s.keptIdx) : null, rank, cell: cells[rank],
      codes: codes ? Uint8Array.from(s.keptIdx, (i) => codes[i]) : null,
      own: isPart(s) && J ? partOwnership(J, s.part) : null };
  });
  const m = mergeClouds(items);
  return { p: m.p, c: m.c, names: parts.map((x) => x.name), from: m.from, ids: parts.map((x) => x.id) };
}
/** the anchor's joints, which the part regions need */
async function ensureSkeleton() {
  const a = anchor();
  if (a && !a.skel && scans.some((x) => inModel(x) && isPart(x))) await skeletonOf(a);
}
const ROWS = [['height', 'Height'], ['inseam', 'Inseam (book)'], ['torso', 'Torso'], ['arm', 'Arm'], ['shoulder_width', 'Shoulder width'],
  ['foot_length', 'Foot length'], ['knee_height', 'Knee height']];
async function measure() {
  const parts = scans.filter(inModel);
  await ensureSkeleton();
  const comb = combine();
  // each whole-body scan alone too (a hand or a foot can't be measured as a body), to see how well they agree
  const wholes = parts.filter((s) => s.id === anchorId || s.part === 'body');
  const bodies = wholes.map((s) => ({ key: s.id, p: worldOf(s, s.keptIdx), c: s.c ? Uint8Array.from(pick(s.c, s.keptIdx)) : null }));
  if (parts.length > 1) bodies.push({ key: 'comb', p: comb.p, c: comb.c, keep: true });
  const r = await busy('Finding landmarks…', () => call({ op: 'measure', bodies }));
  if (!r) return null;
  const by = Object.fromEntries(r.results.map((x) => [x.key, x]));
  const combRes = parts.length > 1 ? by.comb : by[parts[0].id];
  measured = { cols: wholes.map((s) => ({ name: s.name, tint: tintOf(s), m: by[s.id].measurements, error: by[s.id].error })), comb: parts.length > 1 ? combRes : null,
    detail: parts.filter(isPart).map((s) => partName(s).toLowerCase()) };
  combined = combRes?.scan || null;
  if (!combined && parts.length === 1 && !by[parts[0].id].error) {
    // one scan: measure kept it too
    const again = await call({ op: 'measure', bodies: [{ key: 'one', p: bodies[0].p, c: bodies[0].c, keep: true }] });
    combined = again.results[0].scan || null;
  }
  if (combined) combined.names = comb.names;
  drawMeasured();
  return combined;
}
function drawMeasured() {
  const el = $('#meas');
  if (!measured) { el.innerHTML = ''; return; }
  const { cols, comb } = measured;
  const head = cols.map((c) => `<th title="${esc(c.error || '')}"><span class="sw" style="background:${c.tint}"></span>${esc(c.name)}</th>`).join('');
  const body = ROWS.map(([k, label]) => {
    const vals = cols.map((c) => c.m?.[k]).filter(Number.isFinite);
    const spread = vals.length > 1 ? Math.max(...vals) - Math.min(...vals) : null;
    return `<tr><td>${label}</td>${cols.map((c) => `<td>${c.m ? mm(c.m[k]) : '—'}</td>`).join('')}
      ${comb ? `<td class="comb">${comb.measurements ? mm(comb.measurements[k]) : '—'}</td>` : ''}
      ${cols.length > 1 ? `<td class="spread${spread > 15 ? ' big' : ''}">${spread == null ? '' : `±${Math.round(spread / 2)}`}</td>` : ''}</tr>`;
  }).join('');
  const errs = [...cols.filter((c) => c.error).map((c) => `${c.name}: ${c.error}`), ...(comb?.error ? [`Combined: ${comb.error}`] : [])];
  el.innerHTML = `<table class="bm-meas"><thead><tr><th>mm</th>${head}${comb ? '<th>Combined</th>' : ''}${cols.length > 1 ? '<th title="Half the difference between the scans">Agree</th>' : ''}</tr></thead>
    <tbody>${body}</tbody></table>
    ${errs.length ? `<p class="bm-note">${errs.map(esc).join('<br>')}</p>` : ''}
    <p class="bm-note">Found automatically, as in the Fit tab. Each whole-body scan is measured alone too; a scan of one
      part can't be, but its points replace the whole-body scans' there in the combination${measured.detail?.length
        ? ` (${measured.detail.map(esc).join(', ')})` : ''}. The Fit tab keeps points 6 mm apart; Download PLY keeps the
      finer detail. “Agree” over 8 mm is flagged: check those landmarks in the Fit tab.</p>`;
}
$('#measure').addEventListener('click', measure);
$('#save').addEventListener('click', async () => {
  const c = combined || (await measure());
  if (!c) { flash('The combined model could not be measured, so it can\'t go to the Fit tab yet. See the notes under the table.'); return; }
  const had = await fetch('api/scan', { method: 'HEAD' }).then((r) => r.ok).catch(() => false);
  if (had && !confirm('This replaces the body scan in the Fit tab, including landmarks you placed there. Continue?')) return;
  const info = { ...c.info, notes: [`Combined from ${c.names.length} scan${c.names.length === 1 ? '' : 's'} (${c.names.join(', ')}) on the Body model page.`, ...c.info.notes] };
  const doc = { version: 1, date: new Date().toISOString().slice(0, 10), name: `Combined: ${c.names.join(' + ')}`, info, landmarks: c.landmarks,
    measurements: c.measurements, points: packPoints(c.points), colors: c.colors ? packColors(c.colors) : null };
  const ok = await busy('Saving…', () => fetch('api/scan', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(doc) })
    .then((r) => { if (!r.ok) throw new Error(`Saving failed (${r.status}).`); return true; }));
  if (ok) {
    $('#tool').hidden = false;
    $('#tool').innerHTML = `<b>Sent to the Fit tab.</b><p>Open Fit → Body scan to check the landmarks on the combined model.</p>
      <div class="row"><a class="bm-linkbtn" href="./">Open Bike frames</a><button type="button" data-act="dismiss">Stay here</button></div>`;
  }
});
$('#download').addEventListener('click', async () => {
  await ensureSkeleton();
  const { p, c } = combine(4);
  const n = p.length / 3;
  const header = `ply\nformat binary_little_endian 1.0\ncomment body model, units mm, y up\nelement vertex ${n}\nproperty float x\nproperty float y\nproperty float z\n${c ? 'property uchar red\nproperty uchar green\nproperty uchar blue\n' : ''}end_header\n`;
  const stride = 12 + (c ? 3 : 0);
  const buf = new ArrayBuffer(n * stride), dv = new DataView(buf);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 3; k++) dv.setFloat32(i * stride + k * 4, p[i * 3 + k], true);
    if (c) for (let k = 0; k < 3; k++) dv.setUint8(i * stride + 12 + k, c[i * 3 + k]);
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([header, buf], { type: 'application/octet-stream' }));
  a.download = 'body-model.ply';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
});

// ---------------------------------------------------------------------------------------------------------------
themeScene();
hint();
document.querySelector('#colour [data-c=photo]').setAttribute('aria-pressed', 'true');
frame('three');
render();
// for tests: where a scan point (its own coordinates) is on the screen, in client pixels
const screenOf = (s, p) => {
  const v = new THREE.Vector3(...at(shownT(s), p)).project(camera), r = renderer.domElement.getBoundingClientRect();
  return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
};
window.__bm = { noise, autoClean, runAuto, findNoise, orbitBy, zoomBy, panBy, get camera() { return [camera.position.toArray(), controls.target.toArray()]; }, runLimbs, skeletonOf, setColour, get anchor() { return anchor(); }, call, scans, addBuffers, act, setTool, measure, combine, frame, screenOf, get pairs() { return pairs; }, get anchorId() { return anchorId; }, get tool() { return tool; },
  select(id) { selId = id; setTool(null); }, get measured() { return measured; }, isolateAt: async (s, seed) => {
    const r = await call({ op: 'isolate', p: s.p, seed, floorY: s.floorY });
    s.undo.push(s.mask.slice()); s.mask = r.mask; s.isolated = true; afterMaskChange(s); frame(view);
  } };
