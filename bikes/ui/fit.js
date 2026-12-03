// The Fit tab: "here's my body; which frames fit, in which size, with which stem, spacers and saddle position,
// and how will I sit on them?" All the math is static/fit.js (FIT.md); this module is the UI around it.
//
//   About you      height + inseam (one is enough), optional torso/arm/shoulders, flexibility, riding style,
//                  cm or inches (stored in mm). Shows which values were estimated. setBody() after a pause in typing.
//   Best frames    recommend() in a worker (ui/fit-worker.js, ~150 ms of math), best size per model, filtered by the
//                  shared category chips; click to load. Also feeds the stack/reach map overlay (setMapFit in map.js).
//   This frame     fitBike() for the bike shown: saddle height (three methods), setback, stem + spacers, target vs
//                  achieved hoods, a side-view sketch (ui/fit-diagram.js), verdict + reasons, "Apply to bike"
//                  (writes stem/spacers/saddle/crank into state.setup for the Parts tab and the 3D parts).
//   How you'd sit  strain() items with ranges, sources and which ranges are rules of thumb; NOT_MEDICAL.
//   Rider toggle   state.showRider: the 3D rider on the bike (ui/rider.js). While it is on, the strain list is the
//                  strain of what is drawn (drawnStrain), so it matches the rider's colours.
import { state, on, setBody, setSetup, recall, remember, defaultStyle, endShared, replaceSetup } from './state.js';
import { db, esc, title, rowFor, CATEGORY_NAME } from './data.js';
import { addTab } from './tabs.js';
import { initScan } from './scan.js';
import { inCategories, renderCategoryChips, toggleCategory } from './picker.js';
import { setMapFit } from './map.js';
import { completeBody, fitBike, recommend, fitZone, NOT_MEDICAL, SOURCES, STYLES, RANGES } from '../fit.js';
import { fitSideView, fitZoom } from './fit-diagram.js';
import { toeNow } from './parts.js';
import { drawnStrain, setRiderShown } from './rider.js';

const FIELDS = [
  { k: 'height', label: 'Height', main: true },
  { k: 'inseam', label: 'Inseam', main: true },
  { k: 'torso', label: 'Torso' },
  { k: 'arm', label: 'Arm' },
  { k: 'shoulder_width', label: 'Shoulders' },
];
const NAMES = { height: 'height', inseam: 'inseam', torso: 'torso', arm: 'arm', shoulder_width: 'shoulder width', foot_length: 'foot length' };
const MM = { cm: 10, in: 25.4 };
const FLEX = [['low', 'Low'], ['mid', 'Average'], ['high', 'High']];
const VNAME = { good: 'Good fit', ok: 'Workable', poor: 'Poor fit' };
const SNAME = { ok: 'Fine', watch: 'Watch', strain: 'Strain' };
const SHOW = 8;  // best frames listed before "Show all"

let sec = null;
let act = { load() {}, tab() {} };
let units = 'cm';
let rec = null;         // recommend() result for recKey
let recKey = '';
let reqId = 0;
let worker = null;
let busy = false;
let showAll = false;
let typing = null;
let fromForm = false;   // setBody() called by the form itself: don't rewrite the inputs being typed in
let dirty = true;       // the tab needs a render the next time it is visible

const $ = (s) => sec.querySelector(s);
const minus = (s) => String(s).replace(/-/g, '−');
const sgn = (v) => { const r = Math.round(v); return r === 0 ? '±0' : r > 0 ? `+${r}` : `−${-r}`; };
const deg = (a) => `${a > 0 ? '+' : a < 0 ? '−' : ''}${Math.abs(a)}°`;
const bodyKey = () => (state.body ? JSON.stringify([state.body, state.style]) : '');

// ---------- units ----------
function toUnit(mm) {
  const v = mm / MM[units];
  return units === 'cm' ? (Math.round(v * 2) / 2).toFixed(v % 1 ? 1 : 0).replace(/\.0$/, '') : v.toFixed(1).replace(/\.0$/, '');
}
const len = (mm) => `${toUnit(mm)} ${units}`;
// Fit outputs stay in mm (how stems, posts and saddle heights are sold), with inches alongside when asked for.
const mmIn = (mm) => `${Math.round(mm)} mm${units === 'in' ? ` <span class="muted">(${(mm / 25.4).toFixed(1)} in)</span>` : ''}`;
// "84", "84,5", and for inches also 5'10", 5' 10.5, 5'10, 5 10, 5ft 10in (curly quotes and primes too)
export function parseLen(s, u = units) {
  s = String(s).trim().replace(',', '.').replace(/[\u2018\u2019\u2032\u00b4`]/g, "'").replace(/[\u201c\u201d\u2033]|''/g, '"');
  if (!s) return null;
  const ft = u === 'in' && (s.match(/^(\d+)\s*(?:'|ft\.?|feet|foot)\s*(\d+(?:\.\d+)?)?\s*(?:"|in\.?|inch(?:es)?)?$/i)
    || s.match(/^([3-7])\s+(\d{1,2}(?:\.\d+)?)\s*(?:"|in)?$/));
  const v = ft ? +ft[1] * 12 + (+ft[2] || 0) : Number(s.replace(/\s*(cm|in\.?|")$/i, ''));
  return Number.isFinite(v) && v > 0 ? Math.round(v * MM[u]) : NaN;
}

// ---------- setup ----------
export function initFit(handlers) {
  act = { ...act, ...handlers };
  sec = addTab({ id: 'fit', label: 'Fit', after: 'map' });
  sec.classList.add('fit');
  const field = (f) => `<label class="fit-field"><span class="lbl">${f.label}</span><span class="inp">
      <input id="fit-${f.k}" data-k="${f.k}" inputmode="decimal" autocomplete="off" spellcheck="false"
        aria-describedby="fit-est"><span class="u" aria-hidden="true"></span></span></label>`;
  const seg = (id, label, opts) => `<div class="seg" id="${id}" role="group" aria-label="${label}">`
    + opts.map(([v, t]) => `<button type="button" data-v="${v}">${t}</button>`).join('') + '</div>';
  sec.innerHTML = `<div class="pane left fit-in">
    <h2>Your fit</h2>
    <p class="lede">Your measurements → which frames fit, in which size, with which stem, spacers and saddle position.</p>
    <div class="fit-head"><h3>About you</h3>${seg('fit-units', 'Units', [['cm', 'cm'], ['in', 'in']])}</div>
    <form id="fit-form" class="fit-form" novalidate>
      <div class="fit-grid main">${FIELDS.filter((f) => f.main).map(field).join('')}</div>
      <details class="fit-more" id="fit-more"><summary>More measurements <span class="muted">torso, arm, shoulders (optional)</span></summary>
        <div class="fit-grid three">${FIELDS.filter((f) => !f.main).map(field).join('')}</div>
        <p class="note">Torso: floor to the notch at the top of your breastbone, minus your inseam. Arm: the bony point
          of your shoulder to the middle of a closed fist, arm hanging. Shoulders: between those two bony points.</p>
      </details>
      <div class="fit-opt"><span class="lbl">Flexibility</span>${seg('fit-flex', 'Flexibility', FLEX)}</div>
      <div class="fit-opt"><span class="lbl">Riding style</span>${seg('fit-style', 'Riding style', Object.entries(STYLES).map(([k, s]) => [k, s.label]))}</div>
      <p class="note" id="fit-est"></p>
      <p class="fit-err" id="fit-err" role="alert" hidden></p>
    </form>
    <details class="fit-how"><summary>How to measure your inseam</summary>
      <ol><li>Barefoot, back against a wall, feet about 15 cm (6 in) apart.</li>
        <li>Pull a hardback book up between your legs, spine up, firmly, like a saddle.</li>
        <li>Mark the wall at the top of the spine, then measure from the floor to the mark. Do it twice.</li></ol>
      <p class="note">This "cycling inseam" is a few cm longer than a trouser inseam. It sets the saddle height,
        so it matters most. Height alone works too: the rest is estimated from average proportions.</p>
    </details></div>
    <div class="pane side" id="fit-out"></div>`;
  // A shared link's measurements are shown but not stored until the rider says so (state.shared, ui/url.js).
  sec.querySelector('.fit-in').insertAdjacentHTML('afterbegin', `<div class="fit-shared" id="fit-shared" role="status" hidden>
      <p><b>Viewing shared measurements.</b> They are not saved in this browser unless you keep them.</p>
      <div class="row"><button type="button" class="primary" data-act="share-use">Use these</button>
        <button type="button" data-act="share-keep">Keep mine</button></div></div>`);
  initScan({ host: sec.querySelector('.fit-in'), before: sec.querySelector('.fit-in > .fit-head'), len: (mm) => len(mm) });
  $('#fit-shared').addEventListener('click', (e) => {
    const a = e.target.closest('[data-act]')?.dataset.act;
    if (a === 'share-use') { endShared(true); dirty = true; renderFit(); }
    if (a === 'share-keep') {
      const m = recall();
      endShared(false);
      replaceSetup(m.setup || {});
      setBody(m.body ?? null, m.styleChosen ? m.style : null, !!m.styleChosen);
    }
  });

  const mem = recall();
  units = mem.units ?? (navigator.language === 'en-US' ? 'in' : 'cm');
  if (mem.setup && !Object.keys(state.setup).length) state.setup = mem.setup;
  startWorker();

  $('#fit-form').addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(readForm, 320); });
  $('#fit-form').addEventListener('submit', (e) => { e.preventDefault(); clearTimeout(typing); readForm(); });
  $('#fit-form').addEventListener('focusout', () => { if (typing) { clearTimeout(typing); readForm(); } });
  $('#fit-units').onclick = (e) => {
    const b = e.target.closest('[data-v]');
    if (!b || b.dataset.v === units) return;
    units = b.dataset.v; remember({ units }); fillForm(); renderFit();
  };
  $('#fit-flex').onclick = (e) => { const b = e.target.closest('[data-v]'); if (b) readForm({ flexibility: b.dataset.v }); };
  $('#fit-style').onclick = (e) => { const b = e.target.closest('[data-v]'); if (b) readForm({ style: b.dataset.v }); };
  $('#fit-out').addEventListener('click', onOutClick);

  on('fit', () => {
    if (!fromForm) fillForm();
    compute();
    dirty = true; renderFit();
  });
  on('setup', () => { dirty = true; renderFit(); });
  // Until the rider picks a style, it follows the model shown (race/aero -> race, endurance/allroad -> endurance, ...).
  on('change', (why) => {
    if (why === 'model' && !state.styleChosen && state.style !== defaultStyle()) setBody(state.body, defaultStyle(), false);
  });
  let memBody = mem.body;
  try { if (memBody) completeBody(memBody); } catch { memBody = null; }   // a remembered body that no longer adds up
  if (memBody) setBody(memBody, mem.styleChosen ? mem.style : null, !!mem.styleChosen);
  else fillForm();
}

// Read the form into a body; pick = a flexibility or style button that was pressed.
function readForm(pick = {}) {
  typing = null;
  const body = {};
  let bad = null;
  for (const f of FIELDS) {
    const v = parseLen($(`#fit-${f.k}`).value);
    if (Number.isNaN(v)) bad = units === 'in' ? `${f.label}: type inches, like 70 or 5'10".` : `${f.label}: type a number in cm, like 178.`;
    else if (v) body[f.k] = v;
  }
  // what only a body scan knows (knee and ankle heights, foot, build) rides along while the form is edited
  if (state.body?.scan) { body.scan = state.body.scan; if (state.body.foot_length) body.foot_length = state.body.foot_length; }
  const flex = pick.flexibility ?? state.body?.flexibility ?? 'mid';
  if (flex !== 'mid') body.flexibility = flex;
  const style = pick.style ?? state.style;
  const chosen = pick.style ? true : state.styleChosen;
  const err = $('#fit-err');
  if (!bad && (body.height || body.inseam)) {
    try { completeBody(body); } catch (e) { bad = humanError(e.message); }
  }
  err.hidden = !bad;
  err.textContent = bad ?? '';
  if (bad) return;
  const next = body.height || body.inseam ? body : null;
  if (JSON.stringify([next, style, chosen]) === JSON.stringify([state.body, state.style, state.styleChosen])) return;
  fromForm = true;
  try { setBody(next, style, chosen); } finally { fromForm = false; }
  paintSegs();
}

// completeBody's messages are in mm; say it in the units the rider typed.
function humanError(msg) {
  if (/out of range/.test(msg)) return `That height looks wrong: between ${toUnit(1200)} and ${toUnit(2200)} ${units}, please.`;
  if (/Inseam .* of height/.test(msg)) return 'Inseam and height don\'t go together: an inseam is usually 43–50 % of height. Check both (and the units).';
  const m = msg.match(/^(torso|arm) .*looks wrong/);
  if (m) return `That ${m[1]} length looks wrong for your height. Leave it empty to estimate it.`;
  return msg;
}

function fillForm() {
  const b = state.body ?? {};
  for (const f of FIELDS) $(`#fit-${f.k}`).value = b[f.k] ? toUnit(b[f.k]) : '';
  if (FIELDS.some((f) => !f.main && b[f.k])) $('#fit-more').open = true;
  $('#fit-err').hidden = true;
  paintSegs();
}

// Placeholders show the estimate for every field left empty; the unit labels follow the cm/in switch.
function placeholders() {
  const b = state.body ?? {};
  let full = null;
  try { full = state.body ? completeBody(state.body) : null; } catch { full = null; }
  for (const f of FIELDS) {
    const el = $(`#fit-${f.k}`);
    el.placeholder = full && !b[f.k] ? `≈ ${toUnit(full[f.k])}` : f.k === 'height' ? (units === 'cm' ? 'e.g. 178' : 'e.g. 70 or 5\'10') : f.k === 'inseam' ? (units === 'cm' ? 'e.g. 84' : 'e.g. 33') : '';
    el.closest('.inp').querySelector('.u').textContent = units;
  }
}

function paintSegs() {
  const press = (id, v) => $(id).querySelectorAll('[data-v]').forEach((x) => x.setAttribute('aria-pressed', x.dataset.v === v));
  press('#fit-units', units);
  press('#fit-flex', state.body?.flexibility ?? 'mid');
  press('#fit-style', state.style);
  placeholders();
  let full = null;
  try { full = state.body ? completeBody(state.body) : null; } catch { full = null; }
  const est = $('#fit-est');
  if (!full) { est.innerHTML = 'Height or inseam is enough to start; the inseam is the one that matters most.'; return; }
  const d = full.derived.filter((k) => NAMES[k] && k !== 'foot_length');
  est.innerHTML = d.length
    ? `<abbr class="derived" title="Estimated from average body proportions">e</abbr> Estimated from your ${full.derived.includes('height') ? 'inseam' : 'height'}: `
      + d.map((k) => `${NAMES[k]} ${len(full[k])}`).join(', ') + '. Measuring them gives a closer fit.'
    : 'All measured, nothing estimated.';
}

// ---------- recommendations (worker) ----------
function startWorker() {
  try {
    worker = new Worker(new URL('./fit-worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = (e) => done(e.data);
    worker.onerror = () => { worker = null; compute(true); };
    worker.postMessage({ models: db.models });
  } catch { worker = null; }
}

function compute(force = false) {
  const key = bodyKey();
  if (!key) { rec = null; recKey = ''; busy = false; setMapFit(null); return; }
  if (key === recKey && !force) return;
  const id = ++reqId;
  busy = true;
  const msg = { id, body: state.body, style: state.style };
  if (worker) worker.postMessage(msg);
  else setTimeout(() => {  // no worker: run it on the main thread, once typing has paused
    if (id !== reqId) return;
    try { const r = recommend(db.models, msg.body, msg.style); done({ id, result: r }); } catch (e) { done({ id, error: e.message }); }
  }, 0);
}

function done({ id, result, error }) {
  if (id !== reqId) return;  // a newer body is on its way
  busy = false;
  if (error) { rec = null; recKey = ''; setMapFit(null); dirty = true; renderFit(); return; }
  rec = result; recKey = bodyKey();
  const verdicts = new Map(rec.ranked.map((r) => [`${r.modelId}~${r.sizeIndex}`, r.verdict]));
  const hta = medianHta(rec.ranked);
  setMapFit({ verdict: (m, i) => verdicts.get(`${m.id}~${i}`), zone: fitZone(rec.target, hta), hta, style: STYLES[state.style].label });
  dirty = true; renderFit();
}

// The map's "fits" zone is fit.js's fitZone(): the same good rule as the verdicts, drawn for the median head tube
// angle of the frames that fit this rider (or of all frames): each frame's own angle shifts its zone a few mm, and
// the dots carry the exact verdicts.
function medianHta(entries) {
  const pick = (list) => list.map((r) => db.byId.get(r.modelId)?.geometry.head_tube_angle[r.sizeIndex]).filter((v) => v).sort((x, y) => x - y);
  let h = pick(entries.filter((r) => r.verdict === 'good'));
  if (!h.length) h = pick(entries);
  return h.length ? Math.round(h[h.length >> 1] * 2) / 2 : 72;
}

// ---------- rendering ----------
export function renderFit(why) {
  if (!sec || !state.model) return;
  if (state.tab !== 'fit') { dirty = true; return; }
  dirty = false;
  const out = $('#fit-out');
  const banner = $('#fit-shared');
  banner.hidden = !state.shared;
  if (!state.body) {
    out.innerHTML = `<div class="fit-empty"><p>Type your height or inseam above to see:</p>
      <ul><li>the frames that fit you best, in which size,</li><li>the stem, spacers and saddle position each needs,</li>
      <li>where you belong on the stack/reach map,</li><li>and how you'd sit on this bike.</li></ul></div>`;
    return;
  }
  let fit = null, err = null;
  try { fit = fitFor(state.model, state.size); } catch (e) { err = e.message; }
  if (err) { out.innerHTML = `<p class="fit-err">${esc(humanError(err))}</p>`; return; }
  out.innerHTML = bestHtml() + thisHtml(fit) + strainHtml(fit);
  const cats = out.querySelector('#fit-cats');
  if (cats) renderCategoryChips(cats, false);
}

// fitBike for a frame, respecting a bar chosen in the Parts tab (state.setup.bar) if there is one.
function barParts() {
  const b = state.setup.bar || {};
  const p = {};
  if (b.reach != null) p.bar_reach = b.reach;
  if (b.drop != null) p.bar_drop = b.drop;
  if (b.width != null) p.bar_width = b.width;
  return p;
}
function fitFor(m, i, parts = null) {
  const p = { ...barParts(), ...(parts || {}) };
  return fitBike(rowFor(m, i), state.body, state.style, Object.keys(p).length ? p : null);
}

const chip = (v) => `<span class="vchip ${v}">${VNAME[v]}</span>`;
const stemText = (s) => `${s.stem_length} mm ${deg(s.stem_angle)} stem, ${s.spacers_mm} mm spacers${s.bar_reach != null ? `, ${s.bar_reach} mm reach bar` : ''}`;

// The shown frame's toe overlap with the parts on it: the same number as the Parts tab (null if parts aren't loaded).
function toeHere() {
  try { return toeNow(state.model, rowFor(state.model, state.size)); } catch { return null; }
}

function flags(r) {
  const out = [];
  const po = r.saddle.postOffset;
  if (!r.saddle.fits) out.push(['bad', po > 0 ? `Saddle ${Math.round(po)} mm back: beyond the rails` : `Saddle ${Math.round(-po)} mm forward: beyond the rails`]);
  else if (po > 20) out.push(['', `Setback post (${Math.round(po)} mm)`]);
  else if (po < -15) out.push(['', `Saddle ${Math.round(-po)} mm forward`]);
  if (r.standoverClearance != null && r.standoverClearance < 0) out.push(['bad', `Standover ${Math.round(-r.standoverClearance)} mm above your inseam`]);
  else if (r.standoverClearance != null && r.standoverClearance < 20) out.push(['', `${Math.round(r.standoverClearance)} mm standover clearance`]);
  const toe = r.modelId === state.model?.id && r.sizeIndex === state.size ? toeHere() ?? r.toeOverlap : r.toeOverlap;
  if (toe > 0) out.push(['', `Toe overlap ${Math.round(toe)} mm`]);
  return out;
}

function bestHtml() {
  const head = `<div class="fit-head"><h3>Your best frames</h3>
    <button type="button" class="link" data-act="map">See them on the map</button></div>`;
  if (!rec) return head + `<p class="note fit-busy">Ranking every frame for you…</p>`;
  const all = rec.best.filter((r) => { const m = db.byId.get(r.modelId); return m && inCategories(m); });
  const n = { good: 0, ok: 0, poor: 0 };
  for (const r of all) n[r.verdict]++;
  const list = showAll ? all : all.slice(0, SHOW);
  const filt = state.categories.size ? ` (${[...state.categories].map((c) => CATEGORY_NAME[c]).join(', ')})` : '';
  const items = list.map((r, k) => {
    const m = db.byId.get(r.modelId);
    const cur = m === state.model && r.sizeIndex === state.size;
    const fl = flags(r);
    return `<li><button type="button" class="fr${cur ? ' cur' : ''}" data-id="${esc(r.modelId)}" data-i="${r.sizeIndex}"
        ${cur ? 'aria-current="true"' : ''} title="Load ${esc(title(m))} ${esc(r.size)}">
      <span class="rk">${k + 1}</span>
      <span class="nm">${esc(r.brand)} ${esc(r.model)} <b>${esc(r.size)}</b>${cur ? ' <span class="showing"><i class="swatch frame"></i>showing</span>' : ''}</span>
      ${chip(r.verdict)}
      <span class="sub">${stemText(r.setup)} · hoods ${Math.round(r.error)} mm off</span>
      ${fl.length ? `<span class="flags">${fl.map(([c, t]) => `<span class="flag ${c}">${esc(t)}</span>`).join('')}</span>` : ''}
    </button></li>`;
  }).join('');
  return head
    + `<p class="note">The best size of each model for ${/^[aeiou]/i.test(STYLES[state.style].label) ? 'an' : 'a'} ${STYLES[state.style].label.toLowerCase()} position, best first${filt}: `
    + `${n.good} good, ${n.ok} workable, ${n.poor} poor.${busy ? ' <span class="fit-busy">Updating…</span>' : ''}</p>`
    + `<div class="chips fit-cats" id="fit-cats" role="group" aria-label="Category"></div>`
    + (all.length ? `<ol class="fit-best${busy ? ' stale' : ''}" id="fit-best">${items}</ol>` : `<p class="note">No model in the chosen categories.</p>`)
    + (all.length > SHOW ? `<button type="button" class="link" data-act="more">${showAll ? 'Show the top 8' : `Show all ${all.length}`}</button>` : '');
}

// Applied = this fit is on the bike, for this frame and size (and style): the setup records which frame it came from.
function applied(fit) {
  const s = state.setup, x = fit.solution.setup;
  const here = s.fit && s.fit.model === state.model.id && s.fit.size === state.model.sizes[state.size] && s.fit.style === state.style;
  const pt = fit.saddle.point.map((v) => Math.round(v));
  return !!here && s.stem?.length === x.stem_length && s.saddle?.point?.[0] === pt[0] && s.saddle?.point?.[1] === pt[1] && s.stem?.angle === x.stem_angle && s.spacers === x.spacers_mm
    && s.saddle?.height === fit.targets.saddleHeight && s.crank === fit.targets.crank;
}

function thisHtml(fit) {
  const t = fit.targets, sol = fit.solution, ck = sol.cockpit, sp = fit.saddle.point;
  const m = state.model, size = m.sizes[state.size];
  const side = fitSideView(rowFor(m, state.size), fit);
  const zoom = fitZoom(fit);
  const cell = (v) => Math.round(v);
  const meth = t.methods;
  const used = t.saddleHeight;
  const mrow = (name, v) => `<tr class="${Math.abs(v - used) < 0.5 ? 'used' : ''}"><th>${name}</th><td>${mmIn(v)}</td></tr>`;
  const isApplied = applied(fit);
  const onBike = state.setup.stem?.length != null && state.setup.spacers != null && !isApplied;
  let bikeLine = '';
  if (onBike) {
    try {
      const f2 = fitFor(m, state.size, { stem_length: state.setup.stem.length, stem_angle: state.setup.stem.angle ?? -6, spacers_mm: state.setup.spacers });
      bikeLine = `<p class="note">With the parts on the bike now (${stemText(f2.solution.setup)}) the hoods are ${Math.round(f2.solution.error)} mm from your target: ${VNAME[f2.solution.verdict].toLowerCase()}.</p>`;
    } catch { bikeLine = ''; }
  }
  const appliedTo = state.setup.fit && !isApplied ? ` The bike has the fit for ${esc(state.setup.fit.label ?? '')}.` : '';
  return `<div class="fit-this">
    <div class="fit-head"><h3>This frame: ${esc(title(m))} ${esc(size)}</h3>${chip(sol.verdict)}</div>
    <ul class="reasons">${sol.reasons.map((r) => `<li>${esc(minus(r).replace(/ deg\b/g, '°'))}</li>`).join('')}
      ${fit.saddle.fits ? '' : `<li>${esc(fit.saddle.note)}</li>`}
      ${(toeHere() ?? 0) > 0 ? `<li>About ${Math.round(toeHere())} mm of toe overlap with the front tire when turning slowly (same as the Parts tab).</li>` : ''}</ul>
    <figure class="fit-fig">
      <svg viewBox="0 0 ${side.w} ${side.h}" role="img" aria-label="Side view: saddle, target hood point and the hoods with the suggested stem">${side.svg}</svg>
      <figcaption class="fit-key"><span><i class="k-goal"></i>Your hood target</span><span><i class="k-got"></i>Hoods with this stem</span>
        <span><i class="k-aim"></i>Saddle to your hands</span><span><i class="swatch frame"></i>This frame</span></figcaption>
    </figure>
    <div class="fit-zoom">
      <svg viewBox="0 0 ${zoom.w} ${zoom.h}" width="${zoom.w}" height="${zoom.h}" role="img" aria-label="Close-up of the hood target">${zoom.svg}</svg>
      <table class="fit-t"><thead><tr><th></th><th>Target</th><th>Bike</th><th>Off</th></tr></thead><tbody>
        <tr><th>Reach</th><td>${cell(t.hoods[0])}</td><td>${cell(ck.hoods[0])}</td><td>${sgn(sol.dx)}</td></tr>
        <tr><th>Stack</th><td>${cell(t.hoods[1])}</td><td>${cell(ck.hoods[1])}</td><td>${sgn(sol.dy)}</td></tr>
        <tr><th title="Saddle top to hoods, vertical">Drop</th><td>${cell(t.saddleToHoods.drop)}</td><td>${cell(sp[1] - ck.hoods[1])}</td><td>${sgn((sp[1] - ck.hoods[1]) - t.saddleToHoods.drop)}</td></tr>
      </tbody></table>
      <p class="note">Hood position in mm from the bottom bracket; drop is saddle to hoods. In the close-up, the inner ring (8 mm) is close enough for a good fit, the outer (15 mm) for a workable one; a good fit also needs normal parts.</p>
    </div>
    <table class="fit-t parts"><tbody>
      <tr><th>Stem</th><td>${sol.setup.stem_length} mm, ${deg(sol.setup.stem_angle)}</td></tr>
      <tr><th>Spacers</th><td>${sol.setup.spacers_mm} mm</td></tr>
      <tr><th>Saddle height</th><td><b>${mmIn(used)}</b></td></tr>
      <tr><th>Saddle setback</th><td>${mmIn(t.setback)} behind the BB</td></tr>
      <tr><th>Seatpost</th><td class="wrap">${esc(fit.saddle.note)}</td></tr>
      <tr><th>Crank</th><td>${t.crank} mm</td></tr>
    </tbody></table>
    <details class="fit-methods"><summary>Saddle height: three methods, the middle one is used</summary>
      <table class="fit-t"><tbody>${mrow('LeMond: 0.883 × inseam', meth.lemond)}${mrow('Hamley & Thomas: 109 % of inseam from the pedal', meth.hamley)}${mrow('Knee bent 35° at the bottom (pose model)', meth.kneeAngle)}</tbody></table>
      <p class="note">Measured from the middle of the bottom bracket to the top of the saddle, along the seat tube.
        LeMond ignores crank length, so it runs high for short legs on long cranks.</p>
    </details>
    <div class="row fit-apply"><button type="button" id="fit-apply" class="primary" ${isApplied ? 'aria-pressed="true"' : ''}>${isApplied ? 'Applied to the bike' : 'Apply to bike'}</button>
      <span class="muted" id="fit-applied">${isApplied ? 'Stem, spacers, saddle and crank are on the bike (see the Parts tab).' : `Puts this stem, spacers, saddle and crank on the bike.${appliedTo}`}</span></div>
    ${bikeLine}
    <label class="fit-rider"><input type="checkbox" id="fit-rider" ${state.showRider ? 'checked' : ''}>
      Show the rider on the bike <span class="muted">coloured by the joint angles below; Pedal and Angles over the view</span></label>
  </div>`;
}

const RULE = (k) => {
  const r = RANGES[k];
  if (!r) return k === 'armReach';
  return /RULE OF THUMB|convention/i.test(r.note ?? '') || r.sources.includes('fitter');
};
function fmtVal(s, v) { return s.unit === 'deg' ? `${Math.round(v)}°` : `${minus(Math.round(v))} mm`; }
function fmtRange(s) {
  if (!s.range || (s.range[0] === 0 && s.range[1] === 0)) return '';
  const [a, b] = s.range;
  return s.unit === 'deg' ? `${a}–${b}°` : `${minus(a)} to ${minus(b)} mm`;
}

function strainHtml(fit) {
  const drawn = drawnStrain(state.model, state.size);
  const list = drawn ?? fit.strain;
  const items = list.map((s) => {
    const r = RANGES[s.key];
    const why = s.status === 'ok' ? 'Inside the usual range.' : r ? (s.value < s.range[0] ? r.low : r.high) : s.message;
    const src = (s.sources ?? []).map((k) => `<li>${esc(SOURCES[k] ?? k)}</li>`).join('');
    return `<li class="st-${s.status}"><details><summary>
        <i class="sdot" aria-hidden="true"></i><span class="lb${RULE(s.key) ? ' ruled" title="Rule of thumb: a bike-fitter convention, not a range from a study' : ''}">${esc(r?.label ?? s.label)}</span>
        <span class="v">${fmtVal(s, s.value)}</span><span class="st">${SNAME[s.status]}</span></summary>
      <div class="more"><p>${esc(minus(why))}</p>
        <p class="note">${fmtRange(s) ? `Usual: ${fmtRange(s)}. ` : ''}${RULE(s.key) ? '<span class="rot">Rule of thumb</span> ' : '<span class="rot pub">Published range</span> '}${r?.note ? esc(r.note.replace(/RULE OF THUMB[,:]?\s*/i, '').replace(/(\d)-(\d)/g, '$1–$2').replace(/ deg\b/g, '°')) : ''}</p>
        ${src ? `<ul class="src">${src}</ul>` : ''}</div></details></li>`;
  }).join('');
  const n = { ok: 0, watch: 0, strain: 0 };
  for (const s of list) n[s.status]++;
  return `<h3>How you'd sit on it</h3>
    <p class="note">${drawn ? 'With the stem, spacers, saddle and bar drawn on the bike (the rider\'s colours)' : 'With the suggested stem, spacers and saddle on this frame'}, over a whole pedal stroke:
      ${n.ok} fine, ${n.watch} to watch, ${n.strain} strained. <span class="ruled">Dotted</span> ranges are fitter rules of thumb rather than published
      findings. Open a row for what it means and where the range comes from.</p>
    <ul class="strain">${items}</ul>
    <p class="fit-medical"><b>Not medical advice.</b> ${esc(NOT_MEDICAL.replace(/^This is /, 'This is '))}</p>`;
}

function onOutClick(e) {
  const fr = e.target.closest('button.fr');
  if (fr) { const m = db.byId.get(fr.dataset.id); if (m) act.load(m, +fr.dataset.i); return; }
  const c = e.target.closest('[data-cat]');
  if (c) { toggleCategory(c.dataset.cat); return; }
  const a = e.target.closest('[data-act]')?.dataset.act;
  if (a === 'more') { showAll = !showAll; dirty = true; renderFit(); return; }
  if (a === 'map') { act.tab('map'); return; }
  if (e.target.closest('#fit-apply')) { applyFit(); return; }
  if (e.target.closest('#fit-rider')) setRiderShown(e.target.checked);
}

function applyFit() {
  const fit = fitFor(state.model, state.size);
  const t = fit.targets, s = fit.solution.setup;
  setSetup({
    stem: { ...(state.setup.stem || {}), length: s.stem_length, angle: s.stem_angle },
    spacers: s.spacers_mm,
    saddle: { ...(state.setup.saddle || {}), height: t.saddleHeight, setback: Math.round(t.setback),
              point: fit.saddle.point.map((v) => Math.round(v)), own: false },
    crank: t.crank,
    ...(s.bar_reach != null ? { bar: { ...(state.setup.bar || {}), reach: s.bar_reach } } : {}),
    fit: { model: state.model.id, size: state.model.sizes[state.size], style: state.style,
           label: `${title(state.model)} ${state.model.sizes[state.size]}` },
  });
}
