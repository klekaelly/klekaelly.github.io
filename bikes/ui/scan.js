// The Fit section's body scan: load a phone LiDAR scan, check (and drag) the landmarks it found, and use the
// measurements for the fit and the 3D rider. Maths in static/scan.js; processing in ui/scan-worker.js.
//
//   Left pane block (#scan-box): load / status / measurements / Use these measurements / Check the landmarks / Delete.
//   Check view (#scan-view): takes the 3D view's place (body.scan-check) with a front and a side view of the scan,
//   drawn as Points (grey dots, nearer = darker) or Photo (the scan's own colours, from its texture or vertex
//   colours); landmarks are handles you can drag, the numbers in the left pane follow.
//   Storage: /api/scan on this computer (data/scan.json, see api/server.py). The sample body is never saved.
import { state, on, emit, setBody } from './state.js';
import { measureScan, indexPoints, packPoints, unpackPoints, packColors, unpackColors, BOOK_INSEAM_ADD, STORE_CELL } from '../scan.js';
import { completeBody } from '../fit.js';
import { open3d } from './scan3d.js';

const $ = (s) => document.querySelector(s);
let scan = null;        // { date, name, sample, points: Float32Array, colors: Uint8Array | null, landmarks, measurements, info }
let ix = null;          // indexPoints(scan.points), for re-measuring while dragging
let lenText = (mm) => `${Math.round(mm)} mm`;
let busy = false;
let checking = false;
let saveTimer = null;
let orderCache = {};   // draw order (far to near) per view, for the current scan
let baseCache = {};    // the scan drawn without the handles, per view: { key, canvas }
let mode = 'photo';    // 'photo' (when the scan has colours) | 'points'
let dim = '3d';        // '3d' (turn the scan, click to place) | 'flat' (front and side views, drag the handles)
let v3 = null;         // the open 3D view (ui/scan3d.js)

const NAME = {
  top: 'Top of head', crotch: 'Crotch', notch: 'Breastbone notch', acromionL: 'Shoulder tip', acromionR: 'Shoulder tip',
  wristL: 'Wrist', wristR: 'Wrist', kneeL: 'Knee', kneeR: 'Knee', ankleL: 'Ankle', ankleR: 'Ankle', heel: 'Heel', toe: 'Toe',
};
// which coordinates each view lets you drag: [x, y, z] axes by index
const EDIT = {
  front: { top: [1], crotch: [1], notch: [1], acromionL: [0, 1], acromionR: [0, 1], wristL: [0, 1], wristR: [0, 1],
           kneeL: [1], kneeR: [1], ankleL: [1], ankleR: [1] },
  side: { top: [1], notch: [1, 2], crotch: [1], heel: [2], toe: [2] },
};
const GUIDES = ['top', 'notch', 'crotch'];   // drawn as level lines across the views, with their height

export function initScan({ host, before, len }) {
  lenText = len;
  const box = document.createElement('div');
  box.className = 'scan-box';
  box.id = 'scan-box';
  host.insertBefore(box, before);
  const view = document.createElement('section');
  view.className = 'pane stage-alt scan-view';
  view.id = 'scan-view';
  view.setAttribute('aria-labelledby', 'scan-view-title');
  view.hidden = true;
  view.innerHTML = `<header class="mb-head">
      <div><h2 id="scan-view-title">Check the landmarks</h2>
        <p class="muted" id="scan-view-sub"></p></div>
      <div class="seg" id="scan-dim" role="group" aria-label="View">
        <button type="button" data-v="3d">3D</button><button type="button" data-v="flat">Front and side</button>
      </div>
      <div class="seg" id="scan-mode" role="group" aria-label="Show the scan as">
        <button type="button" data-v="points">Points</button><button type="button" data-v="photo">Photo</button>
      </div>
      <button type="button" id="scan-done">Done</button>
    </header>
    <div class="scan-3d" id="scan-3d"></div>
    <div class="scan-views">
      <figure><canvas id="scan-front" aria-label="Front view of the scan"></canvas><figcaption>Front</figcaption></figure>
      <figure><canvas id="scan-side" aria-label="Side view of the scan, facing right"></canvas><figcaption>Side, facing right</figcaption></figure>
    </div>`;
  document.body.append(view);
  $('#scan-done').onclick = () => setChecking(false);
  $('#scan-mode').onclick = (e) => {
    const b = e.target.closest('[data-v]');
    if (b && !b.disabled) { mode = b.dataset.v; v3?.setMode(mode); drawViews(); }
  };
  $('#scan-dim').onclick = (e) => {
    const b = e.target.closest('[data-v]');
    if (b && b.dataset.v !== dim) { dim = b.dataset.v; showDim(); }
  };
  for (const kind of ['front', 'side']) wireCanvas(kind);
  box.addEventListener('click', onClick);
  box.addEventListener('change', (e) => { if (e.target.id === 'scan-file' && e.target.files.length) loadFiles([...e.target.files]); });
  on('change', (why) => { if (why === 'tab' && state.tab !== 'fit') setChecking(false); });
  on('fit', () => renderBox());
  new ResizeObserver(() => { if (checking) drawViews(); }).observe(view);
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && checking) setChecking(false); });
  renderBox();
  fetch('api/scan').then((r) => (r.ok ? r.json() : null)).then((doc) => {
    if (doc && !scan) setScan({ ...doc, points: unpackPoints(doc.points), colors: doc.colors ? unpackColors(doc.colors) : null });
  }).catch(() => {});
}

// ---------- the left-pane block ----------
function renderBox() {
  const box = $('#scan-box');
  if (!box) return;
  if (busy) {
    box.innerHTML = `<h3>Body scan</h3><p class="scan-busy" role="status">${busy}</p>`;
    return;
  }
  const how = `<details class="fit-how scan-how"><summary>How to scan yourself</summary>
      <ol>
        <li>Wear tight clothes (or underwear), no shoes, hair tied back.</li>
        <li>Stand on a clear floor, feet hip-width apart, arms held 30–45° out from your sides, hands in fists. Look straight ahead and stay still.</li>
        <li>Have someone walk slowly around you once with an iPhone Pro, using a LiDAR scanning app (for example 3d Scanner App or Scaniverse). Hold the phone at chest height, then sweep low for the feet and high for the head.</li>
        <li>Export the scan with its colours: <b>GLB</b> (one file with the photo texture), <b>PLY</b> with colours, or <b>OBJ</b> &mdash; for OBJ, pick the .obj, .mtl and the image together. STL works but has no colours. On the phone you can pick from Files.</li>
      </ol>
      <p class="note">The scan is processed in your browser and kept only on this computer (it isn't in links you share). The inseam from a scan reads short, so measuring it once with a book still helps.</p>
    </details>`;
  const load = `<label class="file-btn"><input type="file" id="scan-file" multiple><span>${scan ? 'Load a new scan' : 'Load a scan file'}</span></label>`;
  const combine = '<a class="link" href="body.html">Combine several scans…</a>';
  if (!scan) {
    box.innerHTML = `<h3>Body scan</h3>
      <p class="note scan-lede">Measure yourself from a 3D scan made with an iPhone Pro instead of a tape.</p>
      <div class="row">${load}<button type="button" class="link" data-act="sample">Try a sample body</button>${combine}</div>
      ${how}`;
    return;
  }
  const m = scan.measurements;
  const used = isUsed();
  const row = (name, mm, note = '') => `<tr><th>${name}</th><td>${lenText(mm)}</td><td class="muted">${note}</td></tr>`;
  const date = new Date(scan.date).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  box.innerHTML = `<div class="fit-head"><h3>Body scan</h3><span class="muted">${scan.sample ? 'Sample body, not saved' : `From ${date}`}</span></div>
    ${scan.info?.notes?.length ? `<p class="note">${scan.info.notes.join(' ')}</p>` : ''}
    <table class="scan-t"><tbody>
      ${row('Height', m.height)}
      ${row('Inseam', m.inseam, `scan ${lenText(m.inseamScan)} + ${lenText(BOOK_INSEAM_ADD)}`)}
      ${row('Torso', m.torso, 'notch − inseam')}
      ${row('Arm', m.arm, 'shoulder tip to fist')}
      ${row('Shoulders', m.shoulder_width)}
      ${row('Foot', m.foot_length)}
      ${row('Knee height', m.knee_height)}
      ${row('Ankle height', m.ankle_height)}
    </tbody></table>
    <p class="note">The inseam adds ${lenText(BOOK_INSEAM_ADD)} to the scan's crotch height, because a book pressed up (how bike fitters measure it) sits higher than the skin. If you've measured it with a book, type yours below after using these.</p>
    <div class="row scan-acts">
      ${used ? '<button type="button" class="primary" data-act="use" aria-pressed="true">Using the scan</button>'
             : '<button type="button" class="primary" data-act="use">Use these measurements</button>'}
      <button type="button" data-act="check" aria-expanded="${checking}" aria-controls="scan-view">${checking ? 'Close the check' : 'Check the landmarks'}</button>
    </div>
    <div class="row scan-more">${load}<button type="button" class="link" data-act="delete">${scan.sample ? 'Remove the sample' : 'Delete the scan'}</button>${combine}</div>
    ${how}`;
}

function isUsed() {
  const b = state.body, m = scan?.measurements;
  return !!(b && m && b.scan?.date === scan.date && b.height === m.height && b.inseam === m.inseam && b.arm === m.arm
    && b.torso === m.torso && b.shoulder_width === m.shoulder_width && b.scan.knee_height === m.knee_height);
}

function onClick(e) {
  const a = e.target.closest('[data-act]')?.dataset.act;
  if (a === 'sample') runWorker({ sample: { yaw: 0.6 } }, 'Building a sample body…', { name: 'sample', sample: true });
  else if (a === 'use') useScan();
  else if (a === 'check') setChecking(!checking);
  else if (a === 'delete') deleteScan();
}

function useScan() {
  const m = scan.measurements;
  const b = state.body || {};
  const body = {
    height: m.height, inseam: m.inseam, torso: m.torso, arm: m.arm, shoulder_width: m.shoulder_width, foot_length: m.foot_length,
    scan: { date: scan.date, knee_height: m.knee_height, ankle_height: m.ankle_height, shape: m.shape },
  };
  if (b.flexibility && b.flexibility !== 'mid') body.flexibility = b.flexibility;
  try { completeBody(body); } catch (e) {   // a landmark dragged somewhere impossible
    fail(`These measurements don't add up (${e.message.replace(/ \(.*\)\.?$/, '')}). Check the landmarks, then try again.`);
    return;
  }
  setBody(body, state.style, state.styleChosen);
}

function deleteScan() {
  const msg = scan.sample ? 'Remove the sample body?' : 'Delete the scan from this computer? The measurements you used stay in the form.';
  if (!confirm(msg)) return;
  if (!scan.sample) fetch('api/scan', { method: 'DELETE' }).catch(() => {});
  scan = null; ix = null;
  emit('scan', null);
  setChecking(false);
  if (state.body?.scan) {   // keep the numbers, drop what only the scan knew
    const { scan: _s, ...rest } = state.body;
    setBody(rest, state.style, state.styleChosen);
  }
  renderBox();
}

// ---------- loading ----------
// One scan file, or an OBJ with its .mtl and texture image(s) picked together.
function loadFiles(files) {
  const mb = files.reduce((t, f) => t + f.size, 0) / 1048576;
  if (mb > 400) { alert('That is over 400 MB. Export a lighter version (fewer triangles, or a smaller texture).'); return; }
  const main = files.find((f) => /\.(ply|obj|stl|glb|gltf|usdz)$/i.test(f.name)) ?? files[0];
  busy = `Reading ${main.name}${files.length > 1 ? ` and ${files.length - 1} more` : ''} (${mb.toFixed(mb < 10 ? 1 : 0)} MB)…`;
  renderBox();
  Promise.all(files.map((f) => f.arrayBuffer().then((buffer) => ({ name: f.name, buffer }))))
    .then((list) => runWorker({ files: list }, 'Finding your landmarks…', { name: main.name }, list.map((f) => f.buffer)))
    .catch((err) => fail(`Couldn't open the file: ${err.message}`));
}

function runWorker(msg, label, meta, transfer = []) {
  busy = label;
  renderBox();
  let w;
  try { w = new Worker(new URL('./scan-worker.js', import.meta.url), { type: 'module' }); } catch (err) { fail(err.message); return; }
  w.onmessage = (e) => {
    w.terminate();
    if (e.data.error) { fail(e.data.error); return; }
    busy = false;
    setScan({ ...e.data, ...meta, date: new Date().toISOString() });
    if (!meta.sample) save(0);
    setChecking(true);   // always look at what was found first
  };
  w.onerror = (e) => { w.terminate(); fail(e.message || 'The scan could not be processed.'); };
  w.postMessage(msg, transfer);
}

function fail(text) {
  busy = false;
  renderBox();
  const box = $('#scan-box');
  box.insertAdjacentHTML('beforeend', `<p class="fit-err" role="alert">${text.replace(/</g, '&lt;')}</p>`);
}

function setScan(s) {
  scan = s;
  ix = indexPoints(scan.points);
  orderCache = {}; baseCache = {};
  v3?.close(); v3 = null;
  mode = scan.colors ? 'photo' : 'points';
  renderBox();
  if (checking) showDim();
  emit('scan', scan);   // the rider can be drawn as the scan (ui/rider.js)
}

function save(delay = 800) {
  if (scan) { clearTimeout(save.emitT); save.emitT = setTimeout(() => emit('scan', scan), delay); }   // landmarks moved
  if (!scan || scan.sample) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const doc = { version: 1, date: scan.date, name: scan.name, info: scan.info, landmarks: scan.landmarks,
      measurements: scan.measurements, points: packPoints(scan.points), colors: scan.colors ? packColors(scan.colors) : null };
    fetch('api/scan', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(doc) })
      .then((r) => { if (!r.ok) throw new Error(r.status); })
      .catch(() => fail('The scan could not be saved on the computer; it will be gone after a reload.'));
  }, delay);
}

// ---------- the check view ----------
function setChecking(on) {
  checking = !!(on && scan);
  document.body.classList.toggle('scan-check', checking);
  $('#scan-view').hidden = !checking;
  renderBox();
  if (checking) requestAnimationFrame(showDim);
  else { v3?.close(); v3 = null; }
}

// 3D or the flat front and side views
function showDim() {
  if (!checking) return;
  document.querySelectorAll('#scan-dim [data-v]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.v === dim));
  $('#scan-3d').hidden = dim !== '3d';
  document.querySelector('.scan-views').hidden = dim === '3d';
  $('#scan-view-sub').textContent = dim === '3d'
    ? 'Pick a landmark, then click where it is on your body. Drag to turn, scroll to zoom, right-drag to move.'
    : 'Drag a point that\'s in the wrong place; the Body scan measurements follow it.';
  if (dim === '3d') {
    if (!v3) {
      v3 = open3d($('#scan-3d'), { scan, mode: scan.colors ? mode : 'points', lenText, onPlace: (k, p) => {
        scan.landmarks = { ...scan.landmarks, [k]: p };
        scan.measurements = measureScan(scan.points, scan.landmarks, ix);
        renderBox();
        save();
      } });
    }
  } else { v3?.close(); v3 = null; }
  drawViews();
}

const views = {};   // kind -> { canvas, map: { s, u0, v0 }, handles: [{ key, px, py }] }
let drag = null, hot = null;

function axes(kind) { return kind === 'front' ? [0, 1] : [2, 1]; }   // [screen-right axis, up axis]

function drawViews() {
  if (!scan || !checking) return;
  if (!scan.colors) mode = 'points';
  if (dim === '3d') {   // the switch still shows the colour mode; nothing flat to draw
    document.querySelectorAll('#scan-mode [data-v]').forEach((btn) => {
      btn.setAttribute('aria-pressed', btn.dataset.v === mode);
      if (btn.dataset.v === 'photo') btn.disabled = !scan.colors;
    });
    return;
  }
  document.querySelectorAll('#scan-mode [data-v]').forEach((btn) => {
    btn.setAttribute('aria-pressed', btn.dataset.v === mode);
    if (btn.dataset.v === 'photo') {
      btn.disabled = !scan.colors;
      btn.title = scan.colors ? 'The scan in its own colours' : 'This scan has no colours: export it with its texture (GLB, PLY with colours, or OBJ with its .mtl and image)';
    }
  });
  const wrap = document.querySelector('.scan-views');
  const box = wrap.getBoundingClientRect();
  const P = scan.points, lm = scan.landmarks;
  const H = lm.top[1] + 40;
  let ext = {};
  for (const kind of ['front', 'side']) {
    const [a] = axes(kind);
    let lo = Infinity, hi = -Infinity;
    for (let i = a; i < P.length; i += 3) { if (P[i] < lo) lo = P[i]; if (P[i] > hi) hi = P[i]; }
    ext[kind] = kind === 'side' ? [lo - 40, hi + 150] : [lo - 60, hi + 60];   // room for the labels
  }
  const capH = 26;
  const totalW = ext.front[1] - ext.front[0] + ext.side[1] - ext.side[0];
  const s = Math.min((box.height - capH - 10) / (H + 40), (box.width - 24) / totalW);
  const css = getComputedStyle(document.body);
  const col = (n) => css.getPropertyValue(n).trim();
  for (const kind of ['front', 'side']) {
    const c = $(kind === 'front' ? '#scan-front' : '#scan-side');
    const [a, b] = axes(kind);
    const w = Math.round((ext[kind][1] - ext[kind][0]) * s), h = Math.round((H + 40) * s);
    const dpr = devicePixelRatio || 1;
    c.width = w * dpr; c.height = h * dpr; c.style.width = `${w}px`; c.style.height = `${h}px`;
    const g = c.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const X = (u) => (u - ext[kind][0]) * s, Y = (v) => h - 20 * s - v * s;
    views[kind] = { canvas: c, X, Y, s, kind, inv: (px, py) => [px / s + ext[kind][0], (h - 20 * s - py) / s] };
    // the scan itself, cached per size and mode (dragging only redraws the handles on top)
    const key = `${mode}|${w}|${h}|${dpr}|${col('--ink')}`;
    if (baseCache[kind]?.key !== key) baseCache[kind] = { key, canvas: drawBase(kind, w, h, dpr, X, Y, s, col) };
    g.drawImage(baseCache[kind].canvas, 0, 0, w, h);
    // level guides with their height
    g.font = `600 11px ${css.fontFamily}`;
    g.setLineDash([4, 4]);
    for (const k of GUIDES) {
      if (!EDIT[kind][k] && kind === 'side' && k !== 'notch') continue;
      const y = Y(lm[k][1]);
      g.strokeStyle = col('--muted'); g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke();
    }
    g.setLineDash([]);
    // handles
    const hs = [];
    for (const key of Object.keys(EDIT[kind])) {
      const p = lm[key];
      const px = X(p[a]), py = Y(p[b]);
      hs.push({ key, px, py });
      const on = hot && hot.kind === kind && hot.key === key;
      g.beginPath(); g.arc(px, py, on ? 8 : 6, 0, 2 * Math.PI);
      g.fillStyle = on ? col('--hot') : col('--panel'); g.fill();
      g.lineWidth = 2; g.strokeStyle = on ? col('--hot') : col('--frame'); g.stroke();
      const label = NAME[key] + (GUIDES.includes(key) || key.startsWith('knee') || key.startsWith('ankle') ? ` ${lenText(p[1])}` : '');
      const right = kind === 'front' ? p[0] >= 0 || key === 'top' || key === 'notch' || key === 'crotch' : true;
      const tx = right ? px + 11 : px - 11;
      g.textAlign = right ? 'left' : 'right';
      const ty = py + (key === 'notch' && kind === 'front' ? 20 : 4);   // below the shoulder labels
      g.lineWidth = 4; g.strokeStyle = col('--map-bg'); g.strokeText(label, tx, ty);
      g.fillStyle = col('--ink'); g.fillText(label, tx, ty);
    }
    views[kind].handles = hs;
  }
}

// Points: grey dots, nearer ones darker. Photo: each point's own colour as a small square, far to near, written
// straight into the pixels (fast enough for ~70k points), lightly shaded by depth so the shape still reads.
function drawBase(kind, w, h, dpr, X, Y, s, col) {
  const P = scan.points, C = scan.colors;
  const [a, b] = axes(kind);
  const d = kind === 'front' ? 2 : 0;
  const n = P.length / 3;
  const order = orderCache[kind] ??= Array.from({ length: n }, (_, i) => i)
    .sort((i, j) => (kind === 'front' ? P[i * 3 + d] - P[j * 3 + d] : P[j * 3 + d] - P[i * 3 + d]));
  let dlo = Infinity, dhi = -Infinity;
  for (let i = d; i < P.length; i += 3) { if (P[i] < dlo) dlo = P[i]; if (P[i] > dhi) dhi = P[i]; }
  const near = (i) => { const t = (P[i * 3 + d] - dlo) / (dhi - dlo || 1); return kind === 'front' ? t : 1 - t; };
  const cv = document.createElement('canvas');
  cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
  const g = cv.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.strokeStyle = col('--line-strong'); g.lineWidth = 1;
  g.beginPath(); g.moveTo(0, Y(0)); g.lineTo(w, Y(0)); g.stroke();   // floor
  if (mode === 'photo' && C) {
    const W = cv.width, H = cv.height;
    const img = g.getImageData(0, 0, W, H);
    const px = new Uint32Array(img.data.buffer);
    // a square big enough to close the gaps: from the scan's real spacing (sparse scans have fewer points than the
    // 6 mm store grid would hold; a body's skin is ~1.9 m² at 1780 mm)
    const spacing = Math.max(STORE_CELL, Math.sqrt((1.9e6 * (scan.landmarks.top[1] / 1780) ** 2) / n));
    const r = Math.max(2, Math.ceil(spacing * s * dpr * 1.6));
    const off = Math.floor(r / 2);
    for (const i of order) {
      const x0 = Math.round(X(P[i * 3 + a]) * dpr) - off, y0 = Math.round(Y(P[i * 3 + b]) * dpr) - off;
      const k = 0.78 + 0.22 * near(i);
      const v = (255 << 24) | (Math.min(255, C[i * 3 + 2] * k) << 16) | (Math.min(255, C[i * 3 + 1] * k) << 8) | Math.min(255, C[i * 3] * k);
      for (let yy = Math.max(0, y0); yy < Math.min(H, y0 + r); yy++) {
        const row = yy * W;
        for (let xx = Math.max(0, x0); xx < Math.min(W, x0 + r); xx++) px[row + xx] = v;
      }
    }
    g.putImageData(img, 0, 0);
  } else {
    g.fillStyle = col('--ink');
    const r = Math.max(1, 1.6 * s * 4);
    for (const i of order) {
      g.globalAlpha = 0.08 + 0.32 * near(i);
      g.fillRect(X(P[i * 3 + a]) - r / 2, Y(P[i * 3 + b]) - r / 2, r, r);
    }
    g.globalAlpha = 1;
  }
  return cv;
}

function wireCanvas(kind) {
  const c = $(kind === 'front' ? '#scan-front' : '#scan-side');
  const at = (e) => {
    const r = c.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const pick = (e) => {
    const v = views[kind];
    if (!v) return null;
    const [x, y] = at(e);
    let best = null, bd = 16;
    for (const h of v.handles) { const d = Math.hypot(h.px - x, h.py - y); if (d < bd) { bd = d; best = h; } }
    return best && { kind, key: best.key };
  };
  c.addEventListener('pointerdown', (e) => {
    const p = pick(e);
    if (!p) return;
    drag = p; hot = p;
    try { c.setPointerCapture(e.pointerId); } catch { /* synthetic events have no pointer to capture */ }
    e.preventDefault();
    drawViews();
  });
  c.addEventListener('pointermove', (e) => {
    if (!drag) {
      const p = pick(e);
      const changed = JSON.stringify(p) !== JSON.stringify(hot);
      hot = p; c.style.cursor = p ? 'grab' : '';
      if (changed) drawViews();
      return;
    }
    const v = views[kind];
    const [u, w] = v.inv(...at(e));
    const [a, b] = axes(kind);
    const p = scan.landmarks[drag.key].slice();
    for (const axis of EDIT[kind][drag.key]) p[axis] = Math.round(axis === a ? u : w);
    scan.landmarks = { ...scan.landmarks, [drag.key]: p };
    c.style.cursor = 'grabbing';
    remeasure();
  });
  const end = () => { if (drag) { drag = null; save(); renderBox(); } };
  c.addEventListener('pointerup', end);
  c.addEventListener('pointercancel', end);
}

let raf = 0;
function remeasure() {
  if (raf) return;
  raf = requestAnimationFrame(() => {
    raf = 0;
    scan.measurements = measureScan(scan.points, scan.landmarks, ix);
    drawViews();
    renderBox();
  });
}
