// The side-view drawing next to the enlarged map: this frame (orange), the compared frame (blue) and the frame you
// point at on the map (green, dashed), all with the bottom bracket in the same place. A loupe below magnifies the
// head tube top, because that point is what the map plots: reach across, stack up, measured from the bottom bracket.
// Plain SVG in millimetres (y flipped), strokes in screen pixels.
import { framePoints } from '../frame.js';
import { state } from './state.js';
import { rowFor, title, esc, val, fmt, NAME } from './data.js';

const KEYS = ['stack', 'reach', 'top_tube_horiz', 'head_tube', 'head_tube_angle', 'seat_tube_angle', 'wheelbase', 'chainstay', 'bb_drop', 'trail'];

const along = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const f1 = (n) => n.toFixed(1);
const pt = (p) => `${f1(p[0])},${f1(-p[1])}`;

function outline(P, cls) {
  const ttBack = along(P.bb, P.stTop, 0.93), ttFront = along(P.htTop, P.htBot, 0.14);
  const dtTop = along(P.htTop, P.htBot, 0.86), ssTop = along(P.bb, P.stTop, 0.8);
  const tube = (a, b, extra = '') => `<line class="tb${extra}" x1="${f1(a[0])}" y1="${f1(-a[1])}" x2="${f1(b[0])}" y2="${f1(-b[1])}"/>`;
  const wheel = (c) => `<circle class="wh" cx="${f1(c[0])}" cy="${f1(-c[1])}" r="${f1(P.wheelR)}"/>`;
  return `<g class="sv-bike ${cls}">${wheel(P.rearAxle)}${wheel(P.frontAxle)}`
    + tube(P.bb, P.stTop) + tube(ttBack, ttFront) + tube(P.bb, dtTop) + tube(P.htTop, P.htBot, ' ht')
    + tube(P.htBot, P.frontAxle, ' fk') + tube(P.bb, P.rearAxle, ' st') + tube(ssTop, P.rearAxle, ' st')
    + `<circle class="hd" cx="${f1(P.htTop[0])}" cy="${f1(-P.htTop[1])}" r="5" vector-effect="non-scaling-stroke"/></g>`;
}

// frames: [{ m, i, kind: 'cur' | 'cmp' | 'pv' }]; the first is this frame.
function frames() {
  const out = [{ m: state.model, i: state.size, kind: 'cur' }];
  const c = state.compare;
  if (c && !(c.model === state.model && c.size === state.size)) out.push({ m: c.model, i: c.size, kind: 'cmp' });
  return out;
}

const same = (a, b) => a && b && a.m === b.m && a.i === b.i;

// preview: { m, i } the frame pointed at on the map, or null.
export function renderSideView(el, preview) {
  if (!el || !state.model) return;
  const list = frames();
  if (preview && !list.some((f) => same(f, preview))) list.push({ ...preview, kind: 'pv' });
  for (const f of list) f.P = framePoints(rowFor(f.m, f.i));
  const cur = list[0].P;

  // whole bike
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const { P } of list) {
    x0 = Math.min(x0, P.rearAxle[0] - P.wheelR); x1 = Math.max(x1, P.frontAxle[0] + P.wheelR);
    y0 = Math.min(y0, P.groundY); y1 = Math.max(y1, P.stTop[1], P.htTop[1]);
  }
  x0 -= 30; x1 += 30; y0 -= 24; y1 += 40;
  const order = ['pv', 'cmp', 'cur'];
  const drawn = [...list].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
  const bikes = drawn.map((f) => outline(f.P, f.kind)).join('');
  const guide = `<g class="sv-guide"><line x1="0" y1="0" x2="0" y2="${f1(-cur.htTop[1])}"/>`
    + `<line x1="0" y1="${f1(-cur.htTop[1])}" x2="${f1(cur.htTop[0])}" y2="${f1(-cur.htTop[1])}"/></g>`;
  const ground = `<line class="sv-ground" x1="${f1(x0)}" x2="${f1(x1)}" y1="${f1(-cur.groundY)}" y2="${f1(-cur.groundY)}"/>`;
  // where the loupe looks
  const others = list.slice(1);
  const far = Math.max(0, ...others.map((f) => Math.hypot(f.P.htTop[0] - cur.htTop[0], f.P.htTop[1] - cur.htTop[1])));
  const R = Math.max(30, Math.ceil((far + 14) / 10) * 10);
  const cx = cur.htTop[0], cy = cur.htTop[1];
  const box = `<rect class="sv-lbox" x="${f1(cx - R)}" y="${f1(-cy - R)}" width="${2 * R}" height="${2 * R}" rx="6"/>`;
  const bb = `<circle class="sv-bb" cx="0" cy="0" r="6"/>`;

  // loupe: the head tube region, with a 10 mm grid
  let grid = '';
  for (let v = Math.ceil((cx - R) / 10) * 10; v <= cx + R; v += 10) grid += `<line class="lg${v % 50 ? '' : ' major'}" x1="${v}" x2="${v}" y1="${f1(-cy - R)}" y2="${f1(-cy + R)}"/>`;
  for (let v = Math.ceil((cy - R) / 10) * 10; v <= cy + R; v += 10) grid += `<line class="lg${v % 50 ? '' : ' major'}" y1="${-v}" y2="${-v}" x1="${f1(cx - R)}" x2="${f1(cx + R)}"/>`;
  const arrows = others.map((f) => {
    const d = [f.P.htTop[0] - cx, f.P.htTop[1] - cy];
    if (Math.hypot(...d) < 2) return '';
    return `<line class="sv-arrow ${f.kind}" x1="${f1(cx)}" y1="${f1(-cy)}" x2="${f1(f.P.htTop[0])}" y2="${f1(-f.P.htTop[1])}" marker-end="url(#sv-ah-${f.kind})"/>`;
  }).join('');
  const marker = (k) => `<marker id="sv-ah-${k}" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M1 1 L7 4 L1 7" class="sv-ah ${k}"/></marker>`;

  const rows = others.map((f) => {
    const ds = f.m.geometry.stack[f.i] - state.model.geometry.stack[state.size];
    const dr = f.m.geometry.reach[f.i] - state.model.geometry.reach[state.size];
    return `<li class="${f.kind}"><i class="swatch ${f.kind === 'cmp' ? 'ghost' : 'hot'}"></i>`
      + `<span>${esc(title(f.m))} ${esc(f.m.sizes[f.i])}<br><span class="muted">${words(ds, dr)}</span></span></li>`;
  }).join('');

  el.innerHTML = `<svg class="sv-whole" viewBox="${f1(x0)} ${f1(-y1)} ${f1(x1 - x0)} ${f1(y1 - y0)}" role="img"
      aria-label="Side view of the frames, bottom brackets lined up">${ground}${guide}${bikes}${bb}${box}</svg>
    <div class="sv-detail">
      <svg class="sv-loupe" viewBox="${f1(cx - R)} ${f1(-cy - R)} ${2 * R} ${2 * R}" role="img"
        aria-label="Close-up of the head tube tops"><defs>${marker('cmp')}${marker('pv')}</defs>${grid}${drawn.map((f) => outline(f.P, f.kind)).join('')}${arrows}</svg>
      <div class="sv-text">
        <p class="sv-cap">Head tube top, close up. Grid lines every 10 mm.</p>
        <ul class="sv-list"><li class="cur"><i class="swatch frame"></i><span>${esc(title(state.model))} ${esc(state.model.sizes[state.size])}<br><span class="muted">This frame</span></span></li>${rows}</ul>
        ${others.length ? '' : '<p class="note">Point at a dot on the map to draw that frame here.</p>'}
      </div>
    </div>
    ${table(list)}`;
}

function table(list) {
  const keys = KEYS.filter((k) => list.some((f) => val(f.m, k, f.i) != null));
  const sw = { cur: 'frame', cmp: 'ghost', pv: 'hot' };
  const head = list.map((f) => `<th title="${esc(title(f.m))} ${esc(f.m.sizes[f.i])}"><i class="swatch ${sw[f.kind]}"></i></th>`).join('');
  const rows = keys.map((k) => {
    const base = val(list[0].m, k, list[0].i);
    return `<tr><th>${NAME[k]}</th>` + list.map((f, j) => {
      const v = val(f.m, k, f.i);
      const d = j && v != null && base != null ? v - base : 0;
      const big = Math.abs(d) >= (k.endsWith('angle') ? 0.5 : 5);
      return `<td class="${big ? 'diff' : ''}">${fmt(k, v)}</td>`;
    }).join('') + '</tr>';
  }).join('');
  return `<table class="sv-table"><thead><tr><th></th>${head}</tr></thead><tbody>${rows}</tbody></table>
    <p class="note">Bold: 5 mm or 0.5° or more away from this frame.</p>`;
}

// "9 mm lower, 5 mm further forward" in rider's terms, from stack and reach differences (other minus this).
export function words(ds, dr) {
  const part = (d, more, less) => (Math.abs(d) < 1 ? null : `${Math.abs(Math.round(d))} mm ${d > 0 ? more : less}`);
  const bits = [part(ds, 'higher', 'lower'), part(dr, 'longer reach', 'shorter reach')].filter(Boolean);
  return bits.length ? bits.join(', ') : 'Same stack and reach';
}
