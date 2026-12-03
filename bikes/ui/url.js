// Shareable URL: the hash holds model, size, compare, camera view, tab and the "near" radius, e.g.
//   #m=cannondale-supersix-evo&s=56&c=cannondale-supersix-evo~54&v=side&t=compare
// The Parts tab adds its choices (gs, ch, cs, tw, ...; see ui/parts.js) through addUrlPart().
// Changing the bike or the ghost adds a history entry (so Back undoes it); view, tab and radius changes replace it.
import { state, on, holdShared } from './state.js';
import { modelById } from './data.js';

let set = null;
let applying = false;
let ready = false;
const PUSH = new Set(['model', 'size', 'compare']);

// Other modules add their own keys: addUrlPart({ encode(params), decode(params) -> value, apply(value), events })
// encode writes into the URLSearchParams; decode reads them back; apply(value) sets them (called by apply() below);
// events: state events (e.g. 'setup') after which the hash is rewritten (replace, not a history entry).
const extras = [];
export function addUrlPart(part) {
  extras.push(part);
  for (const ev of part.events ?? []) on(ev, () => write(ev));
}

export function encode() {
  const p = new URLSearchParams();
  const m = state.model;
  p.set('m', m.id);
  p.set('s', m.sizes[state.size]);
  const c = state.compare;
  if (c) p.set('c', `${c.model.id}~${c.model.sizes[c.size]}`);
  if (state.view !== 'three') p.set('v', state.view);
  if (state.tab !== 'frame') p.set('t', state.tab);
  if (state.nearMM !== 10) p.set('n', state.nearMM);
  for (const x of extras) x.encode(p);
  if (state.body) p.set('f', encodeBody(state.body, state.style));
  return '#' + [...p].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');  // keeps ~ readable
}

// Parse a hash into { model, size, compare, view, tab, near }; unknown models or sizes come back as null.
export function decode(hash = location.hash) {
  const p = new URLSearchParams(hash.replace(/^#/, ''));
  const model = modelById(p.get('m'));
  const out = { model, size: null, compare: undefined, view: p.get('v') || 'three', tab: p.get('t') || null,
                near: p.has('n') ? Math.max(2, Math.min(40, +p.get('n') || 10)) : null };
  if (model) { const i = model.sizes.indexOf(p.get('s')); out.size = i >= 0 ? i : null; }
  if (p.has('c')) {
    const [id, size] = p.get('c').split('~');
    const cm = modelById(id);
    const ci = cm ? cm.sizes.indexOf(size) : -1;
    out.compare = cm && ci >= 0 ? { model: cm, size: ci } : null;
  } else out.compare = null;
  out.extras = extras.map((x) => x.decode(p));
  out.fit = p.has('f') ? decodeBody(p.get('f')) : null;
  return out;
}

// Apply a parsed hash through the app's setters. Returns false when the hash names no known model.
export function apply(h, animate = true) {
  if (!h.model) return false;
  applying = true;
  try {
    if (h.near != null) state.nearMM = h.near;
    if (h.model !== state.model) set.setModel(h.model, h.size ?? undefined, animate);
    else if (h.size != null && h.size !== state.size) set.setSize(h.size, animate);
    const c = h.compare;
    const same = (a, b) => (!a && !b) || (a && b && a.model === b.model && a.size === b.size);
    if (!same(c, state.compare)) set.setCompare(c);
    if (h.view !== state.view) set.setView(h.view);
    if (h.tab && h.tab !== state.tab) set.setTab(h.tab);
    // A link with someone's measurements: show them (and the link's parts) without storing either until the rider
    // accepts them in the Fit tab's banner (ui/fit.js).
    const sharedBody = h.fit && set.setBody && JSON.stringify([h.fit.body, h.fit.style]) !== JSON.stringify([state.body, state.style]);
    if (sharedBody) holdShared();
    extras.forEach((x, i) => x.apply(h.extras?.[i]));
    if (sharedBody) set.setBody(h.fit.body, h.fit.style ?? state.style, !!h.fit.style);
  } finally { applying = false; }
  return true;
}

export function initUrl(setters) {
  set = setters;
  on('change', write);
  on('fit', () => write('fit'));
  addEventListener('popstate', () => applyOrFix());
  addEventListener('hashchange', () => applyOrFix());  // a pasted link or edited address bar
}

// Apply the address bar; if it names an unknown model (or size, or anything else that didn't take), put the hash
// for what is actually shown back, so the address bar never shows a link that doesn't match the page.
function applyOrFix() {
  apply(decode());
  if (!state.model) return;
  const hash = encode();
  if (hash !== location.hash) history.replaceState(null, '', hash);
}

function write(why) {
  if (!ready || applying || !state.model) return;
  const hash = encode();
  if (hash === location.hash) return;
  if (PUSH.has(why) && !state.playing) history.pushState(null, '', hash);
  else history.replaceState(null, '', hash);
}

// Start writing the hash (after startup has applied the link or the remembered bike).
export function urlReady() {
  history.replaceState(null, '', encode());
  ready = true;
}

// Rider body for the Fit tab, compact: f=<style>~<flexibility>~<height>~<inseam>~<torso>~<arm>~<shoulders> in mm,
// empty for "not measured", trailing empties dropped, e.g. f=race~mid~1780~840.
const BODY_KEYS = ['height', 'inseam', 'torso', 'arm', 'shoulder_width'];
export function encodeBody(b, style) {
  return [style, b.flexibility ?? 'mid', ...BODY_KEYS.map((k) => (b[k] > 0 ? Math.round(b[k]) : ''))].join('~').replace(/~+$/, '');
}
export function decodeBody(s) {
  const [style, flex, ...v] = String(s).split('~');
  const body = {};
  BODY_KEYS.forEach((k, i) => { const n = Math.round(+v[i]); if (n > 0) body[k] = n; });
  if (!body.height && !body.inseam) return null;
  if (['low', 'high'].includes(flex)) body.flexibility = flex;
  return { body, style: ['race', 'endurance', 'gravel', 'comfort'].includes(style) ? style : null };  // null: the model's default
}
