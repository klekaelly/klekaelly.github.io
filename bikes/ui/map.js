// The stack/reach map: every model/size as a point (reach across, stack up), sizes of one model joined by a line,
// this frame (orange) and the compared one (blue) pinned, a dashed ring of "within N mm". Hover a dot for its numbers,
// click it for a popover (show it / compare with it). The Map section puts the map where the 3D bike usually is, with a
// side view of the frames (ui/sideview.js) beside it that draws whatever dot you point at. The wheel zooms, dragging pans.
// Below it, the "near this one" list: every frame within N mm of the current stack and reach, closest first.
// Plain SVG, no chart library.
import { state, emit } from './state.js';
import { db, esc, title, signed, CATEGORY_NAME } from './data.js';
import { inCategories, renderCategoryChips, toggleCategory } from './picker.js';
import { renderSideView, words } from './sideview.js';
import { VERDICT } from '../fit-data.js';
const VERDICT_GOOD = VERDICT.good.error;

const $ = (s) => document.querySelector(s);
let act = { load() {}, compare() {} };
let mode = 'all';          // 'all' | 'close' | 'zoom' (scrolled or dragged by hand, only while enlarged)
let zoom = null;           // { x0, x1, y0, y1 } in mm while mode === 'zoom'
const big = true;          // the map fills the stage (sized from its box); kept as a name for the zoom/pan code
let pts = [];              // [{ x, y, m, mi, i }] screen positions (viewBox units) for hit testing
let hovered = null;
let picked = null;         // the dot whose popover is open
let svg = null;
let lastDomain = null, lastScale = null;
// Fit overlay, set by ui/fit.js once a body is entered: { zone: [[reach, stack], ...], verdict(m, i) -> good|ok|poor }.
let fit = null;
let fitOn = true;
export function setMapFit(o) { fit = o; renderMap(); }

const cur = () => ({ stack: state.model.geometry.stack[state.size], reach: state.model.geometry.reach[state.size] });

// handlers: load(m, i) shows a frame as this one; compare(m, i) draws it as the blue one (or stops, if it already is).
export function initMap(handlers) {
  act = handlers;
  const home = $('#map-home');
  home.innerHTML = `<header class="mb-head">
      <div><h2>Stack and reach of every frame</h2>
        <p class="muted" id="mb-sub"></p></div>
      <button type="button" id="map-reset" hidden>Reset zoom</button>
    </header>
    <div class="map" id="map"><svg role="img" aria-label="Stack and reach of every frame"></svg></div>
    <div class="map-legend" id="map-legend"></div>
    <div class="map-bar">
      <div class="seg" role="group" aria-label="Map range">
        <button type="button" data-mode="all">All frames</button><button type="button" data-mode="close">Around this one</button>
      </div>
    </div>
    <div class="chips map-cats" id="map-cats" role="group" aria-label="Category"></div>
    <p class="note map-note">Sizes of one model are joined by a line. Click a dot to show that frame or compare with it.</p>`;
  svg = home.querySelector('svg');
  home.querySelector('.seg').addEventListener('click', (e) => {
    const b = e.target.closest('[data-mode]');
    if (b) { mode = b.dataset.mode; zoom = null; closePop(); renderMap(); }
  });
  $('#map-cats').addEventListener('click', (e) => { const b = e.target.closest('[data-cat]'); if (b) toggleCategory(b.dataset.cat); });
  $('#map-reset').onclick = () => { mode = 'all'; zoom = null; renderMap(); };
  $('#map-legend').addEventListener('click', (e) => { if (e.target.closest('#map-fit')) { fitOn = !fitOn; renderMap(); } });

  // pointer: hover shows numbers (and draws the frame in the side view when enlarged); click opens the popover;
  // enlarged, drag pans and the wheel zooms
  let drag = null;
  svg.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    drag = { x: e.clientX, y: e.clientY, moved: false, d: lastDomain && { ...lastDomain } };
  });
  svg.addEventListener('pointermove', (e) => {
    if (drag && big && drag.d) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) > 4) { drag.moved = true; svg.setPointerCapture?.(e.pointerId); hover(null); closePop(); }
      if (drag.moved) {
        const k = +svg.dataset.w / svg.getBoundingClientRect().width;
        const mx = (dx * k) / lastScale.sx, my = (dy * k) / lastScale.sy;
        mode = 'zoom';
        zoom = { x0: drag.d.x0 - mx, x1: drag.d.x1 - mx, y0: drag.d.y0 + my, y1: drag.d.y1 + my };
        renderMap();
        svg.classList.add('panning');
        return;
      }
    }
    hover(hit(e));
  });
  svg.addEventListener('pointerup', (e) => {
    const was = drag; drag = null;
    svg.classList.remove('panning');
    if (was?.moved) return;
    const p = hit(e, 22);
    if (p) openPop(p); else closePop();
  });
  svg.addEventListener('pointerleave', () => { if (!drag?.moved) hover(null); });
  svg.addEventListener('wheel', (e) => {
    if (!big || !lastDomain) return;
    e.preventDefault();
    const rect = svg.getBoundingClientRect(), k = +svg.dataset.w / rect.width;
    const px = (e.clientX - rect.left) * k, py = (e.clientY - rect.top) * k;
    const d = lastDomain, M = lastScale.M, W = +svg.dataset.w, H = +svg.dataset.h;
    const fx = (px - M.l) / (W - M.l - M.r), fy = 1 - (py - M.t) / (H - M.t - M.b);
    const f = Math.exp(Math.sign(e.deltaY) * 0.18);
    let w = (d.x1 - d.x0) * f, h = (d.y1 - d.y0) * f;
    if (w < 24 || h < 24) return;
    const ax = d.x0 + fx * (d.x1 - d.x0), ay = d.y0 + fy * (d.y1 - d.y0);
    mode = 'zoom';
    zoom = { x0: ax - fx * w, x1: ax + (1 - fx) * w, y0: ay - fy * h, y1: ay + (1 - fy) * h };
    closePop();
    renderMap();
  }, { passive: false });
  svg.addEventListener('dblclick', () => { if (big) { mode = 'all'; zoom = null; renderMap(); } });

  $('#map-pop').addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b || !picked) return;
    const { m, i } = picked;
    closePop();
    if (b.dataset.act === 'load') act.load(m, i);
    else if (b.dataset.act === 'cmp') act.compare(m, i);
  });
  addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (picked) { closePop(); e.preventDefault(); }
  });
  addEventListener('pointerdown', (e) => { if (picked && !e.target.closest('#map-pop, .map svg')) closePop(); });
  new ResizeObserver(() => renderMap()).observe(home);

  const range = $('#near-mm');
  range.addEventListener('input', () => { state.nearMM = +range.value; emit('change', 'near'); });

  $('#near').addEventListener('click', (e) => {
    const g = e.target.closest('[data-ghost]');
    if (g) { const [mi, i] = g.dataset.ghost.split(':').map(Number); act.compare(db.models[mi], i); return; }
    const tr = e.target.closest('tr[data-at]');
    if (tr) { const [mi, i] = tr.dataset.at.split(':').map(Number); act.load(db.models[mi], i); }
  });
  $('#near').addEventListener('keydown', (e) => {
    const tr = e.target.closest('tr[data-at]');
    if (tr && e.key === 'Enter' && e.target === tr) { const [mi, i] = tr.dataset.at.split(':').map(Number); act.load(db.models[mi], i); }
  });
  // pointing at a row in the list points at its dot on the map
  $('#near').addEventListener('mouseover', (e) => {
    const tr = e.target.closest('tr[data-at]');
    if (!tr) return;
    const [mi, i] = tr.dataset.at.split(':').map(Number);
    hover(pts.find((p) => p.mi === mi && p.i === i) ?? null);
  });
  $('#near').addEventListener('mouseleave', () => hover(null));
}

// ---------- popover ----------
function openPop(p) {
  picked = p;
  hover(null);
  const pop = $('#map-pop');
  const c = cur(), s = p.m.geometry.stack[p.i], r = p.m.geometry.reach[p.i];
  const isCur = p.m === state.model && p.i === state.size;
  const isCmp = state.compare?.model === p.m && state.compare.size === p.i;
  pop.innerHTML = `<p class="pop-t"><b>${esc(title(p.m))}</b>, size ${esc(p.m.sizes[p.i])}</p>
    <p class="pop-n">Stack ${s}, reach ${r}${isCur ? '' : `<br>${words(s - c.stack, r - c.reach)} than this frame`}</p>`
    + (isCur ? '<p class="pop-n">This is the frame you are looking at.</p>' : `<div class="pop-b">
      <button type="button" data-act="load">Show this frame</button>
      <button type="button" data-act="cmp" class="cmp-btn">${isCmp ? 'Stop comparing' : 'Compare with this'}</button></div>`);
  pop.hidden = false;
  const rect = svg.getBoundingClientRect(), k = rect.width / +svg.dataset.w;
  const tx = rect.left + p.x * k, ty = rect.top + p.y * k;
  const w = pop.offsetWidth, h = pop.offsetHeight;
  pop.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, tx - w / 2))}px`;
  pop.style.top = `${ty - h - 14 < 8 ? ty + 16 : ty - h - 14}px`;
  const sel = svg.querySelector('#map-sel');
  sel?.setAttribute('cx', p.x); sel?.setAttribute('cy', p.y);
  if (big) renderSideView($('#sv'), p);
}
function closePop() {
  if (!picked) return;
  picked = null;
  $('#map-pop').hidden = true;
  svg?.querySelector('#map-sel')?.setAttribute('cx', -99);
  if (big) renderSideView($('#sv'), null);
}

// ---------- scales ----------
function niceStep(span, target) {
  const raw = span / target;
  return [2, 5, 10, 20, 25, 50, 100].find((s) => s >= raw) ?? 100;
}

function domain() {
  const c = cur();
  if (mode === 'zoom' && zoom) return zoom;
  if (mode === 'close') {
    const r = Math.max(30, state.nearMM * 3);
    return { x0: c.reach - r, x1: c.reach + r, y0: c.stack - r * 1.25, y1: c.stack + r * 1.25 };
  }
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const m of db.models) {
    for (const v of m.geometry.reach) { x0 = Math.min(x0, v); x1 = Math.max(x1, v); }
    for (const v of m.geometry.stack) { y0 = Math.min(y0, v); y1 = Math.max(y1, v); }
  }
  const pad = 8;
  return { x0: Math.floor((x0 - pad) / 10) * 10, x1: Math.ceil((x1 + pad) / 10) * 10,
           y0: Math.floor((y0 - pad) / 10) * 10, y1: Math.ceil((y1 + pad) / 10) * 10 };
}

// ---------- drawing ----------
export function renderMap() {
  if (!svg || !state.model || state.tab !== 'map') return;  // only the visible tab draws; setTab re-renders
  let W = 360, H = 420;
  if (big) {
    const box = svg.parentElement.getBoundingClientRect();
    W = Math.max(280, Math.round(box.width)); H = Math.max(280, Math.round(box.height));
  }
  const M = { l: 44, r: 14, t: 26, b: 38 };
  const d = domain();
  lastDomain = d;
  // reach and stack scale independently to fill the plot (1 mm is not the same length on both axes), so the "within
  // N mm" ring is drawn as an ellipse (rx = R * sx, ry = R * sy) to stay a true N mm circle in frame terms
  const sx = (W - M.l - M.r) / (d.x1 - d.x0), sy = (H - M.t - M.b) / (d.y1 - d.y0);
  const X = (r) => M.l + (r - d.x0) * sx;
  const Y = (s) => H - M.b - (s - d.y0) * sy;
  lastScale = { sx, sy, M };
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);

  let g = '';
  // grid + ticks
  const xs = niceStep(d.x1 - d.x0, big ? W / 80 : 6), ys = niceStep(d.y1 - d.y0, big ? H / 60 : 8);
  const minor = (step, s) => (step > 10 && 10 * s >= 5 ? 10 : step);
  const lines = (a0, a1, step, fn) => { const out = []; for (let v = Math.ceil(a0 / step) * step; v <= a1 + 1e-9; v += step) out.push(fn(v)); return out.join(''); };
  g += lines(d.x0, d.x1, minor(xs, sx), (v) => `<line class="gl" x1="${X(v)}" x2="${X(v)}" y1="${M.t}" y2="${H - M.b}"/>`);
  g += lines(d.y0, d.y1, minor(ys, sy), (v) => `<line class="gl" y1="${Y(v)}" y2="${Y(v)}" x1="${M.l}" x2="${W - M.r}"/>`);
  g += lines(d.x0, d.x1, xs, (v) => `<line class="gl major" x1="${X(v)}" x2="${X(v)}" y1="${M.t}" y2="${H - M.b}"/>`
    + `<text class="ax" x="${X(v)}" y="${H - M.b + 14}" text-anchor="middle">${v}</text>`);
  g += lines(d.y0, d.y1, ys, (v) => `<line class="gl major" y1="${Y(v)}" y2="${Y(v)}" x1="${M.l}" x2="${W - M.r}"/>`
    + `<text class="ax" x="${M.l - 6}" y="${Y(v) + 3.5}" text-anchor="end">${v}</text>`);
  g += `<text class="axt" x="${W - M.r}" y="${H - 6}" text-anchor="end">Reach, mm →</text>`;
  g += `<text class="axt" x="${M.l - 6}" y="${M.t - 10}" text-anchor="start">↑ Stack, mm</text>`;

  // clip so close-up mode doesn't draw outside the plot
  g += `<defs><clipPath id="plot"><rect x="${M.l}" y="${M.t}" width="${W - M.l - M.r}" height="${H - M.t - M.b}"/></clipPath></defs>`;
  const c = cur();
  const R = state.nearMM;
  g += `<g clip-path="url(#plot)">`;
  const F = fit && fitOn ? fit : null;
  if (F?.zone) g += `<path class="fitzone" d="M${F.zone.map(([rr, ss]) => `${X(rr).toFixed(1)},${Y(ss).toFixed(1)}`).join('L')}Z"/>`;
  g += `<ellipse class="ring" cx="${X(c.reach)}" cy="${Y(c.stack)}" rx="${R * sx}" ry="${R * sy}"/>`;

  pts = [];
  const r = mode !== 'all' ? 4.2 : big ? 3.6 : 2.7;
  const order = db.models.map((m, mi) => ({ m, mi }))
    .sort((a, b) => rank(a.m) - rank(b.m));  // filtered-out first, current and ghost last (on top)
  for (const { m, mi } of order) {
    const on = inCategories(m) || m === state.model || m === state.compare?.model;
    const cls = [on ? '' : 'off', m === state.model ? 'cur' : '', m === state.compare?.model && m !== state.model ? 'cmpm' : ''].join(' ').trim();
    const P = m.sizes.map((_, i) => [X(m.geometry.reach[i]), Y(m.geometry.stack[i])]);
    g += `<g data-mi="${mi}" class="${cls}"><polyline class="ml" points="${P.map((p) => p.map((v) => v.toFixed(1)).join(',')).join(' ')}"/>`;
    P.forEach(([x, y], i) => {
      const near = on && m !== state.model && Math.hypot(m.geometry.stack[i] - c.stack, m.geometry.reach[i] - c.reach) <= R;
      const v = F && on && m !== state.model && m !== state.compare?.model ? F.verdict(m, i) : null;
      g += `<circle class="md${near ? ' nearpt' : ''}${v ? ` fit-${v}` : ''}" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r}"/>`;
      if (on) pts.push({ x, y, m, mi, i });
    });
    g += '</g>';
  }
  // pins + labels for the current frame and the ghost
  const pin = (m, i, kind) => {
    const x = X(m.geometry.reach[i]), y = Y(m.geometry.stack[i]);
    const left = x > W - 150;
    return `<circle class="pin ${kind}" cx="${x}" cy="${y}" r="${mode !== 'all' ? 7 : 6}"/>`
      + `<text class="plabel" x="${x + (left ? -11 : 11)}" y="${y + (kind === 'cmp' ? 15 : -8)}" text-anchor="${left ? 'end' : 'start'}">${esc(m.model)} ${esc(m.sizes[i])}</text>`;
  };
  const cmp = state.compare;
  if (cmp && !(cmp.model === state.model && cmp.size === state.size)) g += pin(cmp.model, cmp.size, 'cmp');
  g += pin(state.model, state.size, 'cur');
  g += `<circle class="hl" id="map-hl" r="${r + 4}" cx="-99" cy="-99"/>`;
  g += `<circle class="sel" id="map-sel" r="${r + 6}" cx="-99" cy="-99"/>`;
  g += '</g>';
  svg.innerHTML = g;
  svg.querySelectorAll('.nearpt').forEach((el) => el.parentNode.classList.add('hasnear'));
  svg.dataset.w = W; svg.dataset.h = H;
  svg.classList.toggle('dense', mode === 'all');
  if (picked) {
    const p = pts.find((q) => q.m === picked.m && q.i === picked.i);
    if (p) { picked = p; svg.querySelector('#map-sel').setAttribute('cx', p.x); svg.querySelector('#map-sel').setAttribute('cy', p.y); }
  }
  $('#map-reset').hidden = mode !== 'zoom';
  {
    $('#mb-sub').textContent = `${pts.length} frames${state.categories.size ? ' in the chosen categories' : ''}. `
      + 'Each dot is where a frame puts the top of its head tube. Scroll to zoom, drag to move, double-click to see them all.';
    renderSideView($('#sv'), picked ?? hovered);
  }

  document.querySelectorAll('.seg [data-mode]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.mode === mode));
  renderCategoryChips($('#map-cats'), false);
  $('#map-legend').innerHTML = `<span><i class="swatch frame"></i>This frame</span>`
    + (cmp ? `<span><i class="swatch ghost"></i>Compared</span>` : '')
    + `<span><i class="ringkey"><i></i></i>Within ${R} mm</span>`
    + `<span><i class="swatch other"></i>Other frames</span>`
    + (fit ? `<span class="fitkey"><button type="button" class="chip" id="map-fit" aria-pressed="${fitOn}" title="Shade where frames fit your body (Fit tab)">Your fit</button>`
      + (fitOn ? `<span title="Where a frame puts your hoods within ${VERDICT_GOOD} mm of your target with ordinary parts, drawn for a ${fit.hta ?? 72}° head tube; each dot shows that frame's own verdict"><i class="zonekey"></i>Fits with normal parts</span><span><i class="swatch fit-good"></i>Good</span><span><i class="swatch fit-ok"></i>Workable</span></span>` : '</span>') : '');
  renderNear();
}

function rank(m) {
  if (m === state.model) return 3;
  if (m === state.compare?.model) return 2;
  return inCategories(m) ? 1 : 0;
}

// ---------- hover ----------
function hit(e, maxPx = 16) {
  const rect = svg.getBoundingClientRect();
  const k = +svg.dataset.w / rect.width;
  const x = (e.clientX - rect.left) * k, y = (e.clientY - rect.top) * k;
  let best = null, bd = maxPx * k;
  for (const p of pts) {
    const dd = Math.hypot(p.x - x, p.y - y);
    if (dd < bd) { bd = dd; best = p; }
  }
  return best;
}

function hover(p) {
  if (hovered === p) return;
  svg.querySelector('g.hov')?.classList.remove('hov');
  hovered = p;
  const hl = svg.querySelector('#map-hl');
  const tip = $('#tip');
  if (big && !picked) renderSideView($('#sv'), p);
  if (!p) { hl?.setAttribute('cx', -99); tip.hidden = true; svg.style.cursor = ''; return; }
  svg.querySelector(`g[data-mi="${p.mi}"]`)?.classList.add('hov');
  hl.setAttribute('cx', p.x); hl.setAttribute('cy', p.y);
  svg.style.cursor = 'pointer';
  const c = cur(), s = p.m.geometry.stack[p.i], r = p.m.geometry.reach[p.i];
  const isCur = p.m === state.model && p.i === state.size;
  tip.innerHTML = `<b>${esc(title(p.m))}</b>, size ${esc(p.m.sizes[p.i])}<br>Stack ${s}, reach ${r}`
    + (isCur ? '<br>This frame' : `<br>${signed(s - c.stack)} stack, ${signed(r - c.reach)} reach vs this one`)
    + (picked ? '' : '<br><span class="tip-k">Click for options</span>');
  tip.hidden = false;
  const rect = svg.getBoundingClientRect(), k = rect.width / +svg.dataset.w;
  const tx = rect.left + p.x * k, ty = rect.top + p.y * k;
  const tw = tip.offsetWidth, th = tip.offsetHeight;
  tip.style.left = `${Math.max(8, Math.min(innerWidth - tw - 8, tx - tw / 2))}px`;
  tip.style.top = `${ty - th - 12 < 8 ? ty + 14 : ty - th - 12}px`;
}

// ---------- near this one ----------
export function nearFrames(maxMM = state.nearMM) {
  const c = cur(), out = [];
  db.models.forEach((m, mi) => {
    if (!inCategories(m) && m !== state.model) return;
    m.sizes.forEach((_, i) => {
      if (m === state.model && i === state.size) return;
      const ds = m.geometry.stack[i] - c.stack, dr = m.geometry.reach[i] - c.reach;
      const dist = Math.hypot(ds, dr);
      if (dist <= maxMM) out.push({ m, mi, i, ds, dr, dist });
    });
  });
  return out.sort((a, b) => a.dist - b.dist);
}

function renderNear() {
  const R = state.nearMM;
  $('#near-mm').value = R;
  $('#near-mm-out').textContent = `${R} mm`;
  const list = nearFrames();
  const filt = state.categories.size ? ` (${[...state.categories].map((c) => CATEGORY_NAME[c]).join(', ')} only)` : '';
  $('#near-title').textContent = list.length
    ? `${list.length} frame${list.length === 1 ? '' : 's'} within ${R} mm of this one${filt}`
    : `Near this one${filt}`;
  if (!list.length) {
    $('#near').innerHTML = `<p class="note">No other frame has its stack and reach within ${R} mm of ${esc(title(state.model))} ${esc(state.model.sizes[state.size])}. Widen the range to see the closest ones.</p>`;
    return;
  }
  const shown = list.slice(0, 40);
  $('#near').innerHTML = `<table class="near-list"><thead><tr><th style="text-align:left">Frame</th><th>Stack</th><th>Reach</th><th title="Distance in the stack/reach plane">Off by</th><th></th></tr></thead><tbody>`
    + shown.map((n) => {
      const isGhost = state.compare?.model === n.m && state.compare.size === n.i;
      return `<tr class="pickable" tabindex="0" data-at="${n.mi}:${n.i}" title="Load ${esc(title(n.m))} ${esc(n.m.sizes[n.i])}">
        <td><span class="nm">${esc(title(n.m))} ${esc(n.m.sizes[n.i])}</span><br><span class="cat">${CATEGORY_NAME[n.m.category] ?? ''}</span></td>
        <td>${signed(n.ds)}</td><td>${signed(n.dr)}</td><td>${n.dist.toFixed(n.dist < 10 ? 1 : 0)} mm</td>
        <td><button type="button" data-ghost="${n.mi}:${n.i}" aria-pressed="${isGhost}" title="${isGhost ? 'Stop comparing' : 'Draw it in blue over this frame'}">${isGhost ? 'Comparing' : 'Compare'}</button></td></tr>`;
    }).join('') + '</tbody></table>'
    + (list.length > shown.length ? `<p class="note">Showing the closest 40 of ${list.length}. Narrow the range to see fewer.</p>` : '')
    + '<p class="note">Stack and reach differences are the other frame minus this one. Click a row to show that frame.</p>';
}
