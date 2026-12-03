// App state, a tiny event bus, and per-browser memory (localStorage).
//
// What is on screen is decided by `state`; anything that changes it calls one of the setters in app.js, which
// emit 'change' with a reason ('model' | 'size' | 'compare' | 'view' | 'tab' | 'filter' | 'options').
// Panels and wave-2 features subscribe with on('change', fn) instead of reaching into each other.

export const state = {
  model: null,        // the model object being shown (from geometry.json)
  size: 0,            // index into model.sizes
  compare: null,      // { model, size } drawn as the blue ghost, or null
  view: 'three',      // camera view: three | side | front | top
  tab: 'frame',       // panel tab
  wheels: true,
  dims: true,
  hot: null,          // highlighted measurement key
  categories: new Set(),  // category filter for the picker and the map (empty = all)
  nearMM: 10,         // "near this one" radius on the stack/reach map
  shown: null,        // the geometry row currently drawn (mid-animation rows included)
  anim: null,
  playing: null,
  // Wave 2 (Fit + Parts tabs). Change these only through setBody / setSetup below, which emit 'fit' / 'setup'.
  body: null,         // rider measurements for static/fit.js completeBody(): { height, inseam, ... } in mm, or null
  style: 'race',      // riding style for fit.js: race | endurance | gravel | comfort. Until the rider picks one
                      // (styleChosen), it follows the shown model's category: defaultStyle() below.
  styleChosen: false,
  shared: false,      // a shared link's body/setup is on screen and not yet accepted: nothing of it is remembered
  setup: {},          // parts choices for static/parts3d.js configFor(): groupset, rings, cassette, crank, rim, tire,
                      // rimDepth, stem {length, angle}, spacers, bar, cockpit, saddle {height, setback}, crankAngle.
                      // Missing keys = defaults. The Fit tab may write stem/spacers/saddle/crank ("apply my fit");
                      // the Parts tab owns the rest and the 3D parts.
  showParts: true,    // draw components on the bike
  showRider: false,   // draw the rider (needs body)
  crank: 90,          // rider crank angle, fit.js convention (0 = drive pedal at the top, 90 = forward)
  riderAngles: false, // joint-angle arcs + labels on the rider
  riderLook: 'scan',  // 'scan': your body scan as the rider when there is one; 'mannequin'
  riderDrive: false,  // ui/rider.js draws the drivetrain (rider shown); parts.js leaves it out of the bike
};

// The one place the default riding style comes from: the shown model's category.
const CATEGORY_STYLE = { race: 'race', aero: 'race', endurance: 'endurance', allroad: 'endurance', gravel: 'gravel', tt: 'race', track: 'race' };
export function defaultStyle(model = state.model) { return CATEGORY_STYLE[model?.category] ?? 'endurance'; }

// style: a riding style, or null for "not chosen" (then the model's default).
export function setBody(body, style = state.style, chosen = state.styleChosen) {
  state.body = body;
  state.styleChosen = !!(chosen && style);
  state.style = style ?? defaultStyle();
  remember({ body, style: state.styleChosen ? state.style : null, styleChosen: state.styleChosen });
  emit('fit', 'body');
}
export function setSetup(patch) {
  state.setup = { ...state.setup, ...patch };
  remember({ setup: state.setup });
  emit('setup', Object.keys(patch));
}
// Replace the whole setup (e.g. back to the remembered one after declining a shared link).
export function replaceSetup(setup) {
  const keys = [...new Set([...Object.keys(state.setup), ...Object.keys(setup || {})])];
  state.setup = { ...(setup || {}) };
  remember({ setup: state.setup });
  emit('setup', keys);
}

// While a shared link's measurements are on screen (state.shared), remember() leaves these keys alone, so opening a
// link never overwrites this browser's own body and parts until the rider says "Use these".
const HELD = ['body', 'style', 'styleChosen', 'setup'];
export function holdShared() { state.shared = true; }
export function endShared(keep) {
  state.shared = false;
  if (keep) remember({ body: state.body, style: state.styleChosen ? state.style : null, styleChosen: state.styleChosen, setup: state.setup });
}

const subs = new Map();
export function on(ev, fn) {
  if (!subs.has(ev)) subs.set(ev, []);
  subs.get(ev).push(fn);
}
export function emit(ev, detail) {
  for (const fn of subs.get(ev) ?? []) fn(detail);
}

// localStorage can throw (private windows, blocked storage); the app works without it.
const KEY = 'bikes.v1';
export function remember(patch) {
  if (state.shared) patch = Object.fromEntries(Object.entries(patch).filter(([k]) => !HELD.includes(k)));
  if (!Object.keys(patch).length) return;
  try {
    const cur = JSON.parse(localStorage.getItem(KEY) || '{}');
    localStorage.setItem(KEY, JSON.stringify({ ...cur, ...patch }));
  } catch { /* no storage */ }
}
export function recall() {
  try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; }
}
