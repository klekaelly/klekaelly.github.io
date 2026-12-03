// 3D rider on the bike: a mannequin posed by fit.js (riderPose), coloured by strain() and animated per frame.
//
//   alignRider(fit, points)               -> {setup, opts}   make fit.js and parts3d.js agree (see "Conventions")
//   buildRider(pose, body, opts?, colors?) -> THREE.Group     build once per body (meshes sized to the body)
//   updateRider(group, pose, strain?)     -> group           per animation frame: transforms only, no new geometry
//   setStrain(group, strain) / setRiderColors(group, colors?) recolour (strain list / theme change)
//   setAnnotations(group, on)                                 joint-angle arcs + labels (knee, hip, back, shoulder, elbow)
//   disposeRider(group)                                       free geometries/materials, remove label elements
//   riderJoints(pose, opts?)                                  the 3D joint positions (math only; tests use it)
//   toPartsCrank(deg) / toFitCrank(deg)                       crank-angle adapters
//
// Coordinates: mm, x forward, y up, z = rider's right / drive side (the side the viewer's side view faces), BB at 0.
// Not medical advice: show NOT_MEDICAL (fit.js) wherever the heat map is shown.
//
// ---------- Conventions (fit.js vs parts3d.js) ----------
// * Crank angle: fit.js 0 = drive pedal at the top, 90 = forward, 180 = bottom. parts3d.js 0 = drive arm forward
//   (3 o'clock), 90 = bottom (clockwise in the drive-side view). So parts = fit - 90 (toPartsCrank).
// * Hands: fit.js puts the grip at bar + (bar_reach + 25, 25); parts3d's hood point (palm on top of the hood) is
//   bar + (bar_reach + 22, 14). alignRider passes the parts3d point as setup.grip so the hands sit on the drawn hoods;
//   recompute fitAngles/strain with that setup (alignRider's caller does: strain(fitAngles(row, body, setup))).
// * Pedals: fit.js uses MODEL.stanceWidth 125 mm for the foot z; parts3d's pedal body is at qFactor/2 + 54 (128 for
//   148 mm). opts.pedalZ / opts.gripZ (from the parts points) win over pose.z.
// * Crank length: configFor snaps the fit's crank to what the groupset offers; alignRider uses the snapped one.
// * Saddle: both use the saddle-height point (top of the saddle); alignRider passes the parts point through.
// The 2D pose from fit.js is lifted to 3D with exact segment lengths: knees and elbows are re-solved by a 3D
// two-link IK (the fit.js joint is only the bend direction), so thigh/shank/upper arm/forearm keep their lengths.
import * as THREE from './vendor/three.module.js';
import { completeBody, PARTS } from './fit.js';

// Labels need CSS2DObject; its module imports the bare 'three' specifier, which needs the page's import map
// (the app and the preview have one; the bare test runner doesn't, so labels are skipped there).
let CSS2DObject = null;
try { ({ CSS2DObject } = await import('./vendor/CSS2DRenderer.js')); } catch { /* no import map: arcs only */ }

const DEG = Math.PI / 180;
const mod360 = (d) => ((d % 360) + 360) % 360;

/** fit.js crank angle (0 = top) -> parts3d.js crankAngle (0 = forward, 90 = bottom). */
export const toPartsCrank = (fitDeg) => mod360(fitDeg - 90);
/** parts3d.js crankAngle -> fit.js crank angle. */
export const toFitCrank = (partsDeg) => mod360(partsDeg + 90);

/**
 * configFor() choices that build the parts the fit chose: crank, stem, spacers, bar, saddle point.
 * Merge into your own choice: configFor(components, row, {groupset, ...partsChoice(fit)}).
 */
export function partsChoice(fit) {
  const p = { ...PARTS, ...fit.setup.parts };
  return {
    crank: fit.setup.crank, spacers: p.spacers_mm, headsetCap: p.headset_cap_mm,
    stem: { length: p.stem_length, angle: p.stem_angle },
    bar: { width: p.bar_width, reach: p.bar_reach, drop: p.bar_drop },
    saddle: { point: [...(fit.setup.saddle || fit.saddle.point)] },
  };
}

/**
 * Line the fit up with the drawn parts (partPoints()/addParts().points).
 * @param {object} fit fitBike() result (or anything with .setup)
 * @param {object} points parts3d points
 * @returns {{setup: object, opts: {pedalZ, gripZ}}} setup for riderPose()/fitAngles(); opts for buildRider().
 */
export function alignRider(fit, points) {
  const drops = fit.setup.hands === 'drops';
  const grip = drops ? points.dropsR : points.hoodsR;
  return {
    setup: { ...fit.setup, saddle: [points.saddle[0], points.saddle[1]], crank: points.crank, grip: [grip[0], grip[1]] },
    opts: { pedalZ: points.pedalR[2], gripZ: grip[2] },
  };
}

// ---------- colours ----------
// CSS tokens read (with light/dark fallbacks): the mannequin, a calm joint tone (score 0), shoes/helmet,
// then the strain ramp: any score > 0 is at least --watch (amber), rising to --strain (red) at 1.
export const RIDER_TOKENS = {
  '--rider': ['#b8b2a7', '#8c877d'],
  '--rider-calm': ['#8a8478', '#a9a397'],
  '--rider-gear': ['#2b2a28', '#262523'],
  '--watch': ['#e08a0b', '#fbbf24'],
  '--strain': ['#d4202c', '#ff5c5c'],
  '--rider-line': ['#3f3d38', '#d6d3c8'],  // angle arcs inside the range
};
const KEYS = { '--rider': 'body', '--rider-calm': 'calm', '--rider-gear': 'gear', '--watch': 'watch', '--strain': 'strain', '--rider-line': 'line' };

/**
 * Colours from CSS tokens (RIDER_TOKENS), falling back per colour scheme.
 * @param {(name:string)=>string} [css] token reader; default reads document.documentElement
 */
export function riderColors(css) {
  const read = css || ((n) => (typeof document !== 'undefined'
    ? getComputedStyle(document.documentElement).getPropertyValue(n).trim() : ''));
  const dark = typeof matchMedia !== 'undefined' && matchMedia('(prefers-color-scheme: dark)').matches &&
    !(typeof document !== 'undefined' && document.documentElement.dataset.theme === 'light');
  const out = {};
  for (const [token, fb] of Object.entries(RIDER_TOKENS)) out[KEYS[token]] = read(token) || fb[dark ? 1 : 0];
  return out;
}

const _c1 = new THREE.Color(), _c2 = new THREE.Color();
/** Strain score 0..1 -> colour: 0 = calm, > 0 = amber rising to red. */
export function strainColor(score, colors, target = new THREE.Color()) {
  if (!(score > 0)) return target.set(colors.calm);
  const t = Math.min(1, Math.max(0, (score - 0.15) / 0.7));
  return target.copy(_c1.set(colors.watch)).lerp(_c2.set(colors.strain), t);
}

// ---------- 3D pose ----------
const v3 = () => new THREE.Vector3();
const SIDES = ['R', 'L'];
const LIMB = ['hip', 'knee', 'ankle', 'pedal', 'heel', 'toe', 'shoulder', 'elbow', 'wrist', 'grip', 'kneeHint', 'elbowHint', 'ball'];
function newJoints() {
  const J = { gaps: { R: 0, L: 0, armR: 0, armL: 0 }, foot: { R: 0, L: 0 } };
  for (const s of SIDES) { J[s] = {}; for (const k of LIMB) J[s][k] = v3(); }
  for (const k of ['pelvis', 'neck', 'chest', 'head', 'neckBase', 'headBase', 'spineN', 'p1', 'p2', 'pm', 't0', 't1', 't2'])
    J[k] = v3();
  return J;
}

const _d = v3(), _n = v3(), _t = v3();
// 3D two-link IK: joint between a and b with link lengths l1, l2, bending toward `hint` (a direction).
// Writes joint and end (= b, or the farthest reachable point toward b); returns the gap (mm) if out of reach.
function ik3(a, b, l1, l2, hint, joint, end) {
  _d.subVectors(b, a);
  const D = _d.length();
  _d.divideScalar(D || 1);
  if (D >= l1 + l2) {
    joint.copy(a).addScaledVector(_d, l1);
    end.copy(a).addScaledVector(_d, l1 + l2);
    return D - (l1 + l2);
  }
  const Dc = Math.max(D, Math.abs(l1 - l2) + 1e-6);
  const x = (l1 * l1 - l2 * l2 + Dc * Dc) / (2 * Dc);
  const h = Math.sqrt(Math.max(0, l1 * l1 - x * x));
  _n.copy(hint).addScaledVector(_d, -hint.dot(_d));
  if (_n.lengthSq() < 1e-9) _n.set(0, 1, 0).addScaledVector(_d, -_d.y);
  _n.normalize();
  joint.copy(a).addScaledVector(_d, x).addScaledVector(_n, h);
  end.copy(b);
  return 0;
}

const bez = (p0, c, p3, t, out) => out.set(
  (1 - t) ** 2 * p0.x + 2 * (1 - t) * t * c.x + t * t * p3.x,
  (1 - t) ** 2 * p0.y + 2 * (1 - t) * t * c.y + t * t * p3.y, 0);
const bezT = (p0, c, p3, t, out) => out.set(
  2 * (1 - t) * (c.x - p0.x) + 2 * t * (p3.x - c.x), 2 * (1 - t) * (c.y - p0.y) + 2 * t * (p3.y - c.y), 0).normalize();
const _p0 = v3(), _p3 = v3(), _ctl = v3();

function solveJoints(pose, opts, J) {
  const s = pose.seg, j = pose.joints, z = pose.z;
  const pedalZ = opts.pedalZ ?? z.pedal, gripZ = opts.gripZ ?? z.grip;
  for (const side of SIDES) {
    const sg = side === 'R' ? 1 : -1, L = J[side];
    const leg = side === 'R' ? j : pose.far;
    L.hip.set(j.hip[0], j.hip[1], sg * s.hipZ);
    L.pedal.set(leg.pedal[0], leg.pedal[1], sg * pedalZ);
    const ball = leg.ball ?? leg.pedal;   // the ball of the foot: on the spindle unless the cleat moves it (fit.js foot)
    L.ball.set(ball[0], ball[1], sg * pedalZ);
    L.heel.set(leg.heel[0], leg.heel[1], sg * pedalZ);
    L.toe.set(leg.toe[0], leg.toe[1], sg * pedalZ);
    L.ankle.set(leg.ankle[0], leg.ankle[1], sg * pedalZ);
    L.kneeHint.set(leg.knee[0] - j.hip[0], leg.knee[1] - j.hip[1], sg * (z.knee - s.hipZ));
    J.gaps[side] = ik3(L.hip, L.ankle, s.thigh, s.shank, L.kneeHint, L.knee, L.ankle);
    J.foot[side] = -Math.atan2(leg.toe[1] - leg.pedal[1], leg.toe[0] - leg.pedal[0]) / DEG;  // toe-down angle
    L.shoulder.set(j.shoulder[0], j.shoulder[1], sg * s.shoulderZ);
    L.grip.set(j.grip[0], j.grip[1], sg * gripZ);
    L.elbowHint.set(j.elbow[0] - j.shoulder[0], j.elbow[1] - j.shoulder[1], sg * (z.elbow - s.shoulderZ));
    J.gaps['arm' + side] = ik3(L.shoulder, L.grip, s.upperArm, s.forearm, L.elbowHint, L.elbow, L.grip);
    _t.subVectors(L.grip, L.elbow).normalize();
    L.wrist.copy(L.grip).addScaledVector(_t, -s.wristToGrip);
  }
  // Spine: a gentle arc from the hip centre to the shoulder centre, bowed toward the back (more when lower).
  _p0.set(j.hip[0], j.hip[1], 0);
  _p3.set(j.shoulder[0], j.shoulder[1], 0);
  _t.subVectors(_p3, _p0);
  const len = _t.length();
  _t.divideScalar(len);
  J.spineN.set(-_t.y, _t.x, 0);                              // toward the back (left of hip->shoulder)
  const back = Math.atan2(_t.y, _t.x) / DEG;
  const sag = Math.min(0.08, Math.max(0.03, 0.03 + (50 - back) * 0.0022)) * len;
  _ctl.copy(_p0).addScaledVector(_t, len / 2).addScaledVector(J.spineN, 2 * sag);
  bez(_p0, _ctl, _p3, 0.30, J.p1); bezT(_p0, _ctl, _p3, 0.30, J.t1);
  bez(_p0, _ctl, _p3, 0.70, J.p2); bezT(_p0, _ctl, _p3, 0.70, J.t2);
  bez(_p0, _ctl, _p3, 0.50, J.pm);
  bezT(_p0, _ctl, _p3, 0.0, J.t0);
  J.head.set(j.head[0], j.head[1], 0).addScaledVector(_n.set(j.head[0] - j.shoulder[0], j.head[1] - j.shoulder[1], 0).normalize(), -0.012 * pose.seg.head / 0.12);
  bezT(_p0, _ctl, _p3, 1.0, _t);
  J.neckBase.copy(_p3).addScaledVector(_t, 0.02 * pose.seg.head / 0.12).addScaledVector(J.spineN, 0.012 * pose.seg.head / 0.12);
  J.back = back;
  J.hipC = J.hipC || v3(); J.hipC.copy(_p0);
  J.shC = J.shC || v3(); J.shC.copy(_p3);
  J.saddleY = j.saddle[1];
  return J;
}

/**
 * 3D joint positions for a pose (plain arrays; for tests and debugging).
 * @returns {{R: object, L: object, gaps: object, foot: object}} R/L: {hip, knee, ankle, pedal, heel, toe, shoulder,
 *   elbow, wrist, grip} as [x, y, z]; R = drive side (+z, the near leg in fit.js), L = far leg (crank + 180).
 *   Also hipC, shC, pm (spine middle), t0 (spine direction at the hips), head, neckBase, headPitch (degrees).
 */
export function riderJoints(pose, opts = {}) {
  const J = solveJoints(pose, opts, newJoints());
  const out = { gaps: { ...J.gaps }, foot: { ...J.foot } };
  for (const s of SIDES) {
    out[s] = {};
    for (const k of LIMB.slice(0, 10)) out[s][k] = J[s][k].toArray();
  }
  // the trunk and head (for posing a body scan, static/scanrider.js): hip and shoulder centres, the spine's middle,
  // its direction at the hips, the head centre and how the mannequin's head is pitched
  for (const k of ['hipC', 'shC', 'pm', 't0', 'head', 'neckBase']) out[k] = J[k].toArray();
  out.headPitch = HEAD_PITCH / DEG;
  return out;
}

// ---------- geometry ----------
// Tapered limb along +y from 0 to L with rounded ends: radii [[t, r], ...] (t 0..1).
function limbGeo(L, radii, seg = 22) {
  const pts = [];
  const r0 = radii[0][1], r1 = radii[radii.length - 1][1];
  for (let i = 0; i <= 6; i++) { const a = -Math.PI / 2 + (i / 6) * (Math.PI / 2); pts.push(new THREE.Vector2(r0 * Math.cos(a), r0 * Math.sin(a))); }
  // smooth the middle with a Catmull-Rom through the control radii
  const ctl = radii.map(([t, r]) => new THREE.Vector2(r, t * L));
  const curve = new THREE.SplineCurve(ctl);
  for (let i = 1; i < 16; i++) pts.push(curve.getPoint(i / 16));
  for (let i = 0; i <= 6; i++) { const a = (i / 6) * (Math.PI / 2); pts.push(new THREE.Vector2(r1 * Math.cos(a), L + r1 * Math.sin(a))); }
  const g = new THREE.LatheGeometry(pts, seg);
  g.userData.len = L;
  return g;
}

// Shoe, in pedal-local coordinates: origin at the pedal spindle (ball of the foot), x toward the toe along the
// sole, y up from the sole; extruded across z. Sole sits 9 mm above the spindle (pedal body).
function shoeGeo(seg, footLength) {
  const b = seg.ballToAnkle, ah = seg.ankleHeight, tx = seg.toeAhead, hx = -1.5 * b - 6, y0 = 9;
  const s = new THREE.Shape();
  s.moveTo(tx - 16, y0);
  s.splineThru([
    new THREE.Vector2(tx - 1, y0 + 11), new THREE.Vector2(tx - 10, y0 + 27), new THREE.Vector2(tx - 55, y0 + 40),
    new THREE.Vector2(-b * 0.45, y0 + 54), new THREE.Vector2(-b + 28, ah + 6),
  ]);
  s.lineTo(-b - 30, ah + 12);
  s.splineThru([new THREE.Vector2(hx + 6, ah - 12), new THREE.Vector2(hx - 4, y0 + 34), new THREE.Vector2(hx + 14, y0)]);
  s.lineTo(tx - 16, y0);
  const w = Math.max(60, 0.27 * footLength);
  const g = new THREE.ExtrudeGeometry(s, { depth: w, bevelEnabled: true, bevelThickness: 14, bevelSize: 9, bevelSegments: 4, curveSegments: 10 });
  g.translate(0, 0, -w / 2);
  g.computeVertexNormals();
  return g;
}

const SPHERE = () => new THREE.SphereGeometry(1, 32, 20);

// Body proportions for the meshes, in mm for a 1780 mm rider (scaled by height). Radii of limbs at
// [fraction along the segment, radius]; blobs are ellipsoid semi-axes [depth (x), along spine (y), width (z)].
const SHAPE = {
  thigh: [[0, 74], [0.18, 76], [0.55, 63], [0.85, 52], [1, 48]],
  shank: [[0, 46], [0.12, 47], [0.32, 52], [0.65, 38], [0.9, 30], [1, 29]],
  upperArm: [[0, 47], [0.25, 44], [0.7, 38], [1, 34]],
  forearm: [[0, 34], [0.22, 38], [0.6, 31], [1, 25]],
  neck: [[0, 60], [0.5, 53], [1, 50]],
  girdle: [[0, 50], [0.3, 60], [0.5, 66], [0.7, 60], [1, 50]],
  joint: { hip: 76, knee: 49, ankle: 31, shoulder: 54, elbow: 36, wrist: 27 },
  pelvis: [104, 96, 160],
  belly: [104, 150, 142],
  chest: [122, 200, 165],
  head: [100, 114, 80],
  helmet: [132, 124, 100],
  hand: [44, 60, 30],
};

function material(color) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.6, metalness: 0.02 });
}

// Which strain areas (strain()[i].area) colour which meshes: [area, weight]. Joints take the full colour,
// limbs a tint toward it.
const AREA_OF = {
  hip: [['hip', 1]], knee: [['knee', 1]], ankle: [['knee', 0.4]], shoulder: [['shoulders', 1]],
  elbow: [['elbows', 1]], wrist: [['hands', 1]],
  thigh: [['knee', 0.7], ['hip', 0.5]], shank: [['knee', 0.7]], upperArm: [['shoulders', 0.6], ['elbows', 0.5]],
  forearm: [['elbows', 0.6], ['hands', 0.5]], hand: [['hands', 0.8]],
  pelvis: [['hip', 0.6], ['lower back', 0.4]], belly: [['lower back', 0.85]], chest: [['lower back', 0.3], ['shoulders', 0.3]],
  girdle: [['shoulders', 0.6]], neck: [['shoulders', 0.4]],
};
// Glow anchor for an area (drive side, faces the side-view camera).
const ANCHOR = { knee: 'kneeR', hip: 'hipR', 'lower back': 'belly', shoulders: 'shoulderR', elbows: 'elbowR', hands: 'handR' };

/**
 * Build the rider mannequin. Call once per body (and when opts change); then updateRider() per frame.
 * @param {object} pose riderPose() result
 * @param {object} body body as given to fitBike (completeBody fills the rest)
 * @param {object} [opts] {pedalZ, gripZ} from alignRider; annotations (bool, default false); glow (default true)
 * @param {object} [colors] riderColors() result (default: read the CSS tokens)
 * @returns {THREE.Group} name 'rider'; userData.rider holds its state
 */
export function buildRider(pose, body, opts = {}, colors = null) {
  const b = completeBody(body);
  const seg = pose.seg || b.seg;
  const k = b.height / 1780;
  const wk = Math.max(0.85, Math.min(1.2, (b.shoulder_width / b.height) / 0.259)) * k;  // build: shoulder breadth
  const group = new THREE.Group();
  group.name = 'rider';
  const cols = colors || riderColors();
  const sphere = SPHERE();
  const geos = [sphere];
  const mats = [];
  const meshes = {};
  const mk = (name, geo, colorKey = 'body') => {
    const mat = material(cols[colorKey]);
    mats.push(mat);
    const m = new THREE.Mesh(geo, mat);
    m.name = name;
    m.userData.colorKey = colorKey;
    m.userData.part = name.replace(/[RL]$/, '');
    group.add(m);
    meshes[name] = m;
    return m;
  };
  const lathe = (radii, L, f = k) => { const g = limbGeo(L, radii.map(([t, r]) => [t, r * f])); geos.push(g); return g; };
  // How thick each part is, from a body scan (static/scan.js measureScan().shape, ~0.75-1.4); 1 = average build.
  const sh = b.shape || {};
  const F = (part) => (Number.isFinite(sh[part]) ? sh[part] : 1);
  const JOINT_F = { hip: F('thigh'), knee: (F('thigh') + F('shank')) / 2, ankle: F('shank'),
    shoulder: F('upperArm'), elbow: (F('upperArm') + F('forearm')) / 2, wrist: F('forearm') };

  const thighG = lathe(SHAPE.thigh, seg.thigh, k * F('thigh')), shankG = lathe(SHAPE.shank, seg.shank, k * F('shank'));
  const upperG = lathe(SHAPE.upperArm, seg.upperArm, k * F('upperArm'));
  const foreG = lathe(SHAPE.forearm, seg.forearm - seg.wristToGrip, k * F('forearm'));
  const shoeG = shoeGeo(seg, b.foot_length); geos.push(shoeG);
  for (const s of SIDES) {
    mk('thigh' + s, thighG); mk('shank' + s, shankG); mk('upperArm' + s, upperG); mk('forearm' + s, foreG);
    for (const [jn, r] of Object.entries(SHAPE.joint)) mk(jn + s, sphere, 'calm').scale.setScalar(r * k * JOINT_F[jn]);
    mk('hand' + s, sphere).scale.set(SHAPE.hand[0] * k, SHAPE.hand[1] * k, SHAPE.hand[2] * k);
    mk('shoe' + s, shoeG, 'gear');
  }
  for (const n of ['pelvis', 'belly', 'chest']) {
    const [x, y, z] = SHAPE[n];
    const scanned = Number.isFinite(sh[n + 'W']);
    mk(n, sphere).scale.set(x * k * F(n + 'D'), y * k, z * (scanned ? k * F(n + 'W') : n === 'chest' ? wk : k));
  }
  mk('girdle', lathe(SHAPE.girdle, 2 * seg.shoulderZ));
  const J0 = solveJoints(pose, opts, newJoints());
  mk('neck', lathe(SHAPE.neck, neckEnds(J0, k, _a, _b) || 100 * k, k * F('neck')));
  const head = mk('head', sphere);
  head.scale.set(SHAPE.head[0] * k * F('headD'), SHAPE.head[1] * k, SHAPE.head[2] * k * F('headW'));
  // helmet and glasses ride on the head (scales relative to the head ellipsoid)
  const helmetG = new THREE.SphereGeometry(1, 36, 14, 0, Math.PI * 2, 0, Math.PI * 0.5); geos.push(helmetG);
  const helmet = mk('helmet', helmetG, 'gear');
  head.add(helmet);
  helmet.scale.set(SHAPE.helmet[0] / SHAPE.head[0], SHAPE.helmet[1] / SHAPE.head[1], SHAPE.helmet[2] / SHAPE.head[2]);
  helmet.position.set(-0.1, -0.02, 0);
  helmet.rotation.z = 14 * DEG;

  const state = { meshes, mats, geos, colors: cols, opts: { glow: true, ...opts }, k, seg, J: newJoints(), strain: null,
    areas: {}, annotations: null, glow: null };
  group.userData.rider = state;

  if (state.opts.glow && typeof document !== 'undefined') {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grd.addColorStop(0, 'rgba(255,255,255,1)'); grd.addColorStop(0.35, 'rgba(255,255,255,.55)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd; g.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(c);
    const mat = new THREE.SpriteMaterial({ map: tex, color: cols.strain, transparent: true, depthWrite: false, depthTest: false, opacity: 0 });
    const sp = new THREE.Sprite(mat);
    sp.scale.setScalar(260 * k);
    sp.renderOrder = 5;
    sp.visible = false;
    sp.name = 'glow';
    group.add(sp);
    state.glow = sp;
    state.glowTex = tex;
  }
  updateRider(group, pose, null);
  if (opts.annotations) setAnnotations(group, true);
  return group;
}

// ---------- per frame ----------
const _x = v3(), _y = v3(), _z = v3(), _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), ZW = new THREE.Vector3(0, 0, 1);
// Point mesh's local +y from a to b (local z kept as close to world z as possible); scale.y = |ab| / built length.
function place(mesh, a, b) {
  _y.subVectors(b, a);
  const L = _y.length();
  _y.divideScalar(L || 1);
  _x.crossVectors(_y, ZW);
  if (_x.lengthSq() < 1e-8) _x.set(1, 0, 0);
  _x.normalize();
  _z.crossVectors(_x, _y);
  _m.makeBasis(_x, _y, _z);
  mesh.quaternion.setFromRotationMatrix(_m);
  mesh.position.copy(a);
  const built = mesh.geometry.userData.len;
  if (built) mesh.scale.y = L / built;
}
// Orient a blob: local y along dir (in the side plane), local z = world z.
function orient(mesh, dir) {
  mesh.rotation.set(0, 0, Math.atan2(dir.y, dir.x) - Math.PI / 2);
}
const _a = v3(), _b = v3(), _dir = v3();
const HEAD_PITCH = -12 * DEG;  // looking ahead, slightly down
// Neck from the base (between the shoulders) to under the back of the skull; returns its length.
function neckEnds(J, k, a, b) {
  a.copy(J.neckBase);
  b.set(-0.42 * SHAPE.head[0] * k, -0.72 * SHAPE.head[1] * k, 0).applyAxisAngle(ZW, HEAD_PITCH).add(J.head);
  return a.distanceTo(b);
}

/**
 * Move the rider to a new pose (call every animation frame). Only sets transforms; recolours when `strain`
 * is a new array (pass null/undefined to keep the colours).
 * @param {THREE.Group} group buildRider() result
 * @param {object} pose riderPose() result
 * @param {Array} [strain] strain() result
 */
export function updateRider(group, pose, strain) {
  const st = group.userData.rider;
  const J = solveJoints(pose, st.opts, st.J);
  const M = st.meshes, k = st.k;
  for (const s of SIDES) {
    const L = J[s];
    place(M['thigh' + s], L.hip, L.knee);
    place(M['shank' + s], L.knee, L.ankle);
    place(M['upperArm' + s], L.shoulder, L.elbow);
    place(M['forearm' + s], L.elbow, L.wrist);
    for (const jn of Object.keys(SHAPE.joint)) M[jn + s].position.copy(L[jn]);
    // hand: fist around the hood, along the forearm, palm on top
    const hand = M['hand' + s];
    place(hand, L.wrist, L.grip);
    hand.scale.y = SHAPE.hand[1] * k;
    _dir.subVectors(L.grip, L.wrist).normalize();
    hand.position.copy(L.wrist).addScaledVector(_dir, 0.72 * SHAPE.hand[1] * k);
    const shoe = M['shoe' + s];
    shoe.position.copy(L.ball);
    shoe.rotation.set(0, 0, -J.foot[s] * DEG);
  }
  // pelvis: tilts part way with the back; bottom rests on the saddle top
  _dir.copy(J.t0).lerp(_a.set(0, 1, 0), 0.35).normalize();
  const P = M.pelvis;
  orient(P, _dir);
  const ext = Math.hypot(P.scale.x * _dir.x, P.scale.y * _dir.y);  // half-height of the tilted ellipse
  P.position.set(J.hipC.x - 14 * k, J.saddleY + ext - 3 * k, 0);
  // belly + chest along the spine arc
  const B = M.belly, C = M.chest;
  orient(B, J.t1);
  B.position.copy(J.p1).addScaledVector(J.spineN, 4 * k);
  orient(C, J.t2);
  C.position.copy(J.p2).addScaledVector(J.t2, 34 * k).addScaledVector(J.spineN, 14 * k);
  // shoulder girdle across, neck, head (looking ahead, slightly down)
  place(M.girdle, J.L.shoulder, J.R.shoulder);
  M.girdle.position.addScaledVector(J.spineN, 14 * k);
  M.girdle.position.addScaledVector(J.t2, 8 * k);
  M.head.position.copy(J.head);
  M.head.rotation.set(0, 0, HEAD_PITCH);
  neckEnds(J, k, _a, _b);
  place(M.neck, _a, _b);
  // strain colours + glow
  if (strain && strain !== st.strain) setStrain(group, strain);
  if (st.glow && st.glow.visible) {
    const anchor = M[ANCHOR[st.glowArea]];
    if (anchor) st.glow.position.copy(anchor.position).add(_a.set(0, 0, 60 * k));
    const t = (typeof performance !== 'undefined' ? performance.now() : 0) / 1000;
    st.glow.material.opacity = st.glowBase * (0.8 + 0.2 * Math.sin(t * 2.4));
  }
  if (st.annotations && st.annotations.on) updateAnnotations(st, pose);
  return group;
}

/** Recolour joints and limbs from a strain() list (worst score per area). */
export function setStrain(group, strain) {
  const st = group.userData.rider;
  st.strain = strain;
  const areas = {};
  for (const it of strain || []) areas[it.area] = Math.max(areas[it.area] || 0, it.score || 0);
  st.areas = areas;
  applyColors(st);
}

/** Re-read theme colours (call when the colour scheme changes). */
export function setRiderColors(group, colors = null) {
  const st = group.userData.rider;
  st.colors = colors || riderColors();
  applyColors(st);
}

const _col = new THREE.Color();
function applyColors(st) {
  const cols = st.colors;
  for (const m of Object.values(st.meshes)) {
    const key = m.userData.colorKey;
    if (key === 'gear') { m.material.color.set(cols.gear); continue; }
    let s = 0;  // weighted worst score of the areas this mesh shows
    for (const [area, weight] of AREA_OF[m.userData.part] || []) s = Math.max(s, (st.areas[area] || 0) * weight);
    if (key === 'calm') strainColor(s, cols, m.material.color);
    else {
      m.material.color.set(cols.body);
      if (s > 0) m.material.color.lerp(strainColor(s, cols, _col), Math.min(1, 0.4 + 0.55 * s));
    }
  }
  if (st.glow) {
    let worst = null, ws = 0;
    for (const [area, sc] of Object.entries(st.areas)) if (sc > ws && ANCHOR[area]) { worst = area; ws = sc; }
    st.glowArea = worst;
    st.glow.visible = ws >= 0.5;
    st.glowBase = 0.18 + 0.32 * ws;
    st.glow.material.color.set(cols.strain);
  }
  if (st.annotations) for (const a of st.annotations.items) a.dirty = true;
}

// ---------- annotations ----------
const ARC_N = 32;
const ANN = [
  // key, label, strain key (colour + value), joint that hosts the arc
  { key: 'knee', name: 'Knee', strainKey: 'kneeExtension', area: 'knee' },
  { key: 'hip', name: 'Hip', strainKey: 'hipClosed', area: 'hip' },
  { key: 'back', name: 'Back', strainKey: 'back', area: 'lower back' },
  { key: 'shoulder', name: 'Shoulder', strainKey: 'shoulder', area: 'shoulders' },
  { key: 'elbow', name: 'Elbow', strainKey: 'elbow', area: 'elbows' },
];

function makeAnnotations(group) {
  const st = group.userData.rider;
  const root = new THREE.Group();
  root.name = 'angles';
  group.add(root);
  const items = ANN.map((a) => {
    const arcGeo = new THREE.BufferGeometry();
    arcGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array((ARC_N + 1) * 3), 3));
    const rayGeo = new THREE.BufferGeometry();
    rayGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(4 * 3), 3));
    const mat = new THREE.LineBasicMaterial({ color: st.colors.line, depthTest: false, transparent: true, opacity: 0.95 });
    const rayMat = new THREE.LineBasicMaterial({ color: st.colors.line, depthTest: false, transparent: true, opacity: 0.45 });
    const arc = new THREE.Line(arcGeo, mat);
    const rays = new THREE.LineSegments(rayGeo, rayMat);
    arc.renderOrder = rays.renderOrder = 6;
    arc.frustumCulled = rays.frustumCulled = false;
    root.add(arc, rays);
    st.geos.push(arcGeo, rayGeo);
    st.mats.push(mat, rayMat);
    let label = null;
    if (CSS2DObject && typeof document !== 'undefined') {
      const el = document.createElement('div');
      el.className = 'rider-angle';
      el.style.cssText = 'font:600 11.5px/1.2 var(--font, system-ui, sans-serif);font-variant-numeric:tabular-nums;' +
        'color:var(--ink,#1d1d1b);background:var(--panel,#fbfaf7);padding:2px 6px;border-radius:4px;' +
        'border:1.5px solid var(--line,#dcd8cf);white-space:nowrap;pointer-events:none';
      label = new CSS2DObject(el);
      label.renderOrder = 7;
      root.add(label);
    }
    return { ...a, arc, rays, label, text: '', dirty: true };
  });
  st.annotations = { root, items, on: false };
}

/** Show or hide the joint-angle arcs and labels (built on first use). */
export function setAnnotations(group, on) {
  const st = group.userData.rider;
  if (!st.annotations) makeAnnotations(group);
  const A = st.annotations;
  A.on = !!on;
  A.root.visible = A.on;
  for (const it of A.items) if (it.label) it.label.visible = A.on;  // CSS2DRenderer ignores parent visibility
}

const _v = v3(), _u = v3(), _w = v3();
function writeArc(it, vtx, dirA, dirB, R, z) {
  const a0 = Math.atan2(dirA.y, dirA.x);
  let da = Math.atan2(dirB.y, dirB.x) - a0;
  while (da > Math.PI) da -= 2 * Math.PI;
  while (da < -Math.PI) da += 2 * Math.PI;
  const p = it.arc.geometry.attributes.position;
  for (let i = 0; i <= ARC_N; i++) {
    const a = a0 + (da * i) / ARC_N;
    p.setXYZ(i, vtx.x + R * Math.cos(a), vtx.y + R * Math.sin(a), z);
  }
  p.needsUpdate = true;
  it.arc.geometry.computeBoundingSphere();
  const r = it.rays.geometry.attributes.position, L = R * 1.6;
  r.setXYZ(0, vtx.x, vtx.y, z); r.setXYZ(1, vtx.x + dirA.x * L, vtx.y + dirA.y * L, z);
  r.setXYZ(2, vtx.x, vtx.y, z); r.setXYZ(3, vtx.x + dirB.x * L, vtx.y + dirB.y * L, z);
  r.needsUpdate = true;
  if (it.label) {
    const mid = a0 + da / 2;
    it.label.position.set(vtx.x + (R + 46) * Math.cos(mid), vtx.y + (R + 46) * Math.sin(mid), z);
  }
}

function updateAnnotations(st, pose) {
  const J = st.J, k = st.k, j = pose.joints;
  const byKey = {};
  for (const s of st.strain || []) byKey[s.key] = s;
  const zNear = (p) => p.z + 120 * k;  // in front of the near-side limbs in the side view
  for (const it of st.annotations.items) {
    let vtx, value, R = 80 * k;
    if (it.key === 'knee') {
      vtx = J.R.knee;
      writeArc(it, vtx, _u.subVectors(J.R.hip, vtx).normalize(), _w.subVectors(J.R.ankle, vtx).normalize(), R, zNear(vtx));
      value = pose.angles.knee;
    } else if (it.key === 'hip') {
      vtx = J.R.hip;
      writeArc(it, vtx, _u.subVectors(J.shC, J.hipC).normalize(), _w.subVectors(J.R.knee, vtx).normalize(), R * 1.25, zNear(vtx) + 30 * k);
      value = pose.angles.hip;
    } else if (it.key === 'back') {
      vtx = _v.copy(J.hipC);
      writeArc(it, vtx, _u.set(1, 0, 0), _w.subVectors(J.shC, J.hipC).normalize(), R * 2.4, zNear(J.R.hip) + 30 * k);
      value = pose.angles.back;
    } else if (it.key === 'shoulder') {
      vtx = J.R.shoulder;
      writeArc(it, vtx, _u.subVectors(J.hipC, J.shC).normalize(), _w.subVectors(J.R.grip, vtx).normalize(), R, zNear(vtx));
      value = pose.angles.shoulder;
    } else {
      vtx = J.R.elbow;
      writeArc(it, vtx, _u.subVectors(J.R.shoulder, vtx).normalize(), _w.subVectors(J.R.wrist, vtx).normalize(), R * 0.8, zNear(vtx));
      value = pose.angles.elbow;
    }
    const s = byKey[it.strainKey];
    const score = s ? s.score : 0;
    let text = `${it.name} ${Math.round(value)}°`;
    if (it.key === 'knee' && s) text += ` · ${Math.round(s.value)}° at bottom`;
    if (it.key === 'hip' && s) text += ` · ${Math.round(s.value)}° closed`;
    if (it.dirty) {
      const col = score > 0 ? strainColor(score, st.colors, _col) : _col.set(st.colors.line);
      it.arc.material.color.copy(col);
      it.rays.material.color.copy(col);
      if (it.label) it.label.element.style.borderColor = score > 0 ? `#${col.getHexString()}` : '';
      it.dirty = false;
    }
    if (it.label && text !== it.text) { it.label.element.textContent = text; it.text = text; }
  }
}

/** Free the rider's geometries, materials and label elements (call before dropping it). */
export function disposeRider(group) {
  const st = group.userData.rider;
  if (!st) return;
  group.removeFromParent();
  for (const g of st.geos) g.dispose();
  for (const m of st.mats) m.dispose();
  if (st.glow) { st.glow.material.dispose(); st.glowTex.dispose(); }
  if (st.annotations) for (const it of st.annotations.items) it.label?.element.remove();
}
