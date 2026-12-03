// Your body scan as the rider: the scan's points split into body parts and moved with the rider's skeleton
// (rider3d.js riderJoints) every frame, so the scan sits on the saddle, holds the hoods and pedals.
//
//   prepareScanRider(scan)          -> rig     scan: { points (canonical mm), colors?, landmarks } (static/scan.js)
//   poseScanRider(rig, joints, out?) -> Float32Array world positions (bike coordinates, mm) for riderJoints(pose)
//   scanRiderJoints(rig)            -> the scan's own joints (bike axes, standing), for checks
//
// Pure math, no three.js (the drawing is in ui/rider.js).
//
// How (linear blend skinning with a two-bone rule per limb):
// * Axes: the scan's canonical frame (x = person's left, y up, z forward) turned into the bike's (x forward, y up,
//   z = rider's right): (x, y, z) -> (z, y, -x). Scan side L is the rider's left (far side, -z), as in rider3d.js.
// * Parts: limbs by merge.js segment() (nearest bone over its radius), then the body split into pelvis, lower and
//   upper trunk by height between the hip and shoulder joints, the head and neck above the breastbone notch, and
//   each foot below its ankle.
// * Each part has a proximal joint and a bone. Per frame the bone is turned onto the rider's bone the shortest way
//   after its parent's turn (so a thigh turns with the pelvis, then on to the knee), stretched along the bone to the
//   rider's length (0.8-1.25x), and moved onto the rider's joint. The hip and shoulder are where the pelvis and trunk
//   carry the scan's own hip and shoulder, so the skin doesn't tear at a different width; the knee, ankle, elbow and
//   wrist are the rider's, so hands and feet land on the hoods and pedals.
// * Near a joint a point follows two parts in part (smoothstep): at the hips, shoulders, trunk, neck and feet from the
//   parent over 5.5 % of height past the joint; at the knees and elbows half and half at the joint, over 5.5 % of
//   height either side, so the skin on both sides bends instead of one side sticking out.
// * Joint heights that look off (crotch, knees, ankles outside generous ranges of height) are replaced by typical
//   ones and listed in rig.notes, so a mis-found landmark doesn't bend a leg in the wrong place.
// * The head keeps upright and turns by the mannequin's head pitch (looking ahead), carried by the upper trunk.
import { skeleton, withEnds, segment, v3 } from './merge.js';

// part codes: merge.js PARTS 0-8 (0 becomes the lower trunk), plus these
export const PELVIS = 9, HEAD = 10, FOOT_L = 11, FOOT_R = 12, UPPER = 13;
const LOWER = 0;
const PARENT = { 0: PELVIS, 13: 0, 10: 13, 1: 13, 2: 1, 3: 13, 4: 3, 5: PELVIS, 6: 5, 7: PELVIS, 8: 7, 11: 6, 12: 8, 9: -1 };
export const PART_NAMES = { 9: 'pelvis', 0: 'lower trunk', 13: 'upper trunk', 10: 'head', 1: 'left upper arm', 2: 'left forearm',
  3: 'right upper arm', 4: 'right forearm', 5: 'left thigh', 6: 'left shin', 7: 'right thigh', 8: 'right shin', 11: 'left foot', 12: 'right foot' };

const toBike = (p) => [p[2], p[1], -p[0]];
const smooth = (x) => { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); };

/**
 * The arm joints from the scan's shape when the arms are held away from the body (T or A pose): the points beyond
 * the shoulder tip, their mean direction from the shoulder, the hand end the farthest along it. More reliable there
 * than a narrowest-section wrist (a fist or a mitten hand fools that). Null when the arm is down by the side.
 */
function armFromShape(P, sh, acr, side, H) {
  const pts = [];
  for (let i = 0; i < P.length; i += 3) if (P[i] * side > Math.abs(acr[0]) + 0.025 * H && P[i + 1] > 0.45 * H) pts.push([P[i], P[i + 1], P[i + 2]]);
  if (pts.length < 300) return null;
  let m = [0, 0, 0];
  for (const q of pts) m = v3.add(m, q);
  m = v3.mul(m, 1 / pts.length);
  const dir = v3.norm(v3.sub(m, sh));
  if (Math.abs(dir[0]) < 0.6) return null;   // not held out sideways
  let end = 0;
  for (const q of pts) end = Math.max(end, v3.dot(v3.sub(q, sh), dir));
  if (end < 0.3 * H) return null;
  return v3.add(sh, v3.mul(dir, end - 0.1 * H));   // wrist: about a hand length in from the fingertips
}

/** Build the rig once per scan (a few ms for ~50k points). */
export function prepareScanRider(scan) {
  const lm = scan.landmarks, P0 = scan.points;
  const Jc = skeleton(lm);                                  // canonical joints (merge.js)
  const H = Jc.H;
  for (const [s, side] of [['L', 1], ['R', -1]]) {
    const w = armFromShape(P0, Jc[`shoulder${s}`], lm[`acromion${s}`], side, H);
    if (w) { Jc[`wrist${s}`] = w; Jc[`elbow${s}`] = v3.lerp(Jc[`shoulder${s}`], w, 0.56); }
  }
  // a crotch landmark far off (a closed leg gap reads too low) would put the hips at the wrong height: use the
  // typical hip joint height then (Winter: ~0.51-0.53 of height), and say so
  // Same for the knees and ankles (Drillis & Contini proportions; the ranges are generous).
  const notes = [];
  const hip0 = (Jc.hipL[1] + Jc.hipR[1]) / 2;
  if (hip0 < 0.46 * H || hip0 > 0.58 * H) {
    for (const s of ['L', 'R']) Jc[`hip${s}`][1] = 0.515 * H;
    notes.push(`crotch (${Math.round(lm.crotch[1])} mm)`);
  }
  for (const [j, lo, hi, typ] of [['knee', 0.255, 0.315, 0.285], ['ankle', 0.028, 0.062, 0.042]]) {
    const bad = ['L', 'R'].filter((s) => !(Jc[`${j}${s}`][1] > lo * H && Jc[`${j}${s}`][1] < hi * H));
    for (const s of bad) Jc[`${j}${s}`] = [Jc[`${j}${s}`][0], typ * H, Jc[`${j}${s}`][2]];
    if (bad.length) notes.push(`${j}s (${bad.map((s) => Math.round(lm[`${j}${s}`][1])).join(' and ')} mm)`);
  }
  if (notes.length) notes.splice(0, notes.length, `These landmarks look off, so typical heights were used for them: ${notes.join(', ')}. Check them in the Fit tab's landmarks.`);
  withEnds(Jc, H);
  const B = 0.055 * H;                                       // half the width of the blend zone at a joint
  const seg = segment(P0, Jc, { blend: 0.055 });            // codes 0-8, w (one-sided at the hips and shoulders)
  const n = P0.length / 3;
  const codes = seg.codes, w = seg.w;
  const hipY = (Jc.hipL[1] + Jc.hipR[1]) / 2, shY = (Jc.shoulderL[1] + Jc.shoulderR[1]) / 2;
  const notchY = lm.notch[1];
  const shX = (Math.abs(Jc.shoulderL[0]) + Math.abs(Jc.shoulderR[0])) / 2;
  for (let i = 0; i < n; i++) {
    const y = P0[i * 3 + 1], x = P0[i * 3];
    const c = codes[i];
    if (c === 0) {
      if (y > notchY + 0.01 * H && Math.abs(x) < shX * 0.8) { codes[i] = HEAD; w[i] = smooth((y - notchY - 0.01 * H) / (0.05 * H)); continue; }
      const f = (y - hipY) / (shY - hipY);
      if (f < 0.12) { codes[i] = PELVIS; w[i] = 1; } else if (f < 0.55) { codes[i] = LOWER; w[i] = smooth((f - 0.12) / 0.15); } else { codes[i] = UPPER; w[i] = smooth((f - 0.55) / 0.15); }
    } else if ((c === 6 || c === 8) && y < Jc[c === 6 ? 'ankleL' : 'ankleR'][1]) {
      const a = Jc[c === 6 ? 'ankleL' : 'ankleR'][1];
      codes[i] = c === 6 ? FOOT_L : FOOT_R;
      w[i] = smooth((a - y) / (0.025 * H));
    }
  }
  // Each point is lerp(part `from`, part `to`, t). Hips, shoulders, trunk, neck, feet: from the parent, one-sided
  // (t = w). Knees and elbows: two-sided, half and half at the joint, so the skin on both sides bends with it.
  const from = new Uint8Array(n), to = new Uint8Array(codes), t = Float32Array.from(w);
  for (let i = 0; i < n; i++) from[i] = PARENT[codes[i]] < 0 ? codes[i] : PARENT[codes[i]];
  const MID = { 5: ['hipL', 'kneeL', 6], 7: ['hipR', 'kneeR', 8], 1: ['shoulderL', 'elbowL', 2], 3: ['shoulderR', 'elbowR', 4] };
  const LOW = { 6: ['kneeL', 'ankleL'], 8: ['kneeR', 'ankleR'], 2: ['elbowL', 'wristL'], 4: ['elbowR', 'wristR'] };
  const along = (p, a, b) => { const ab = v3.sub(b, a), L = v3.len(ab); return [v3.dot(v3.sub(p, a), v3.mul(ab, 1 / L)), L]; };
  const across = (x) => smooth((x + B) / (2 * B));         // 0 at -B, 0.5 at the joint, 1 at +B
  for (let i = 0; i < n; i++) {
    const c = codes[i], p = [P0[i * 3], P0[i * 3 + 1], P0[i * 3 + 2]];
    if (MID[c]) {                                           // upper limb near its distal joint: toward the lower part
      const [a, b, child] = MID[c], [s, L] = along(p, Jc[a], Jc[b]);
      if (s - L > -B) { from[i] = c; to[i] = child; t[i] = across(s - L); }
    } else if (LOW[c]) {                                    // lower limb near its proximal joint: from the upper part
      const [a] = LOW[c], [s] = along(p, Jc[a], Jc[LOW[c][1]]);
      if (s < B) { from[i] = PARENT[c]; to[i] = c; t[i] = across(s); } else { from[i] = c; to[i] = c; t[i] = 1; }
    }
  }
  // to the bike's axes
  const P = new Float32Array(P0.length);
  for (let i = 0; i < P0.length; i += 3) { P[i] = P0[i + 2]; P[i + 1] = P0[i + 1]; P[i + 2] = -P0[i]; }
  const J = {};
  for (const k of Object.keys(Jc)) if (Array.isArray(Jc[k])) J[k] = toBike(Jc[k]);
  J.hipC = v3.lerp(J.hipL, J.hipR, 0.5);
  J.shC = v3.lerp(J.shoulderL, J.shoulderR, 0.5);
  J.mid = v3.lerp(J.hipC, J.shC, 0.5);
  J.neck = [J.shC[0], notchY + 0.04 * H, J.shC[2]];
  for (const s of ['L', 'R']) J[`toe${s}`] = [J[`ankle${s}`][0] + 0.12 * H, 0.012 * H, J[`ankle${s}`][2]];
  return { P, colors: scan.colors || null, codes, from, to, t, J, H, n, notes };
}
export const scanRiderJoints = (rig) => rig.J;


// --- small rigid maths: R as 9 numbers row-major
const mulR = (A, B) => { const C = new Array(9); for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) C[r * 3 + c] = A[r * 3] * B[c] + A[r * 3 + 1] * B[3 + c] + A[r * 3 + 2] * B[6 + c]; return C; };
const apR = (R, v) => [R[0] * v[0] + R[1] * v[1] + R[2] * v[2], R[3] * v[0] + R[4] * v[1] + R[5] * v[2], R[6] * v[0] + R[7] * v[1] + R[8] * v[2]];
const I3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
function arc(u, v) {   // shortest rotation taking unit u onto unit v
  const c = v3.dot(u, v), k = v3.cross(u, v), s = v3.len(k);
  if (s < 1e-9) {
    if (c > 0) return I3;
    const q = v3.norm(Math.abs(u[0]) < 0.9 ? v3.cross(u, [1, 0, 0]) : v3.cross(u, [0, 1, 0]));
    return [2 * q[0] * q[0] - 1, 2 * q[0] * q[1], 2 * q[0] * q[2], 2 * q[1] * q[0], 2 * q[1] * q[1] - 1, 2 * q[1] * q[2], 2 * q[2] * q[0], 2 * q[2] * q[1], 2 * q[2] * q[2] - 1];
  }
  const a = v3.mul(k, 1 / s), C = 1 - c;
  return [c + a[0] * a[0] * C, a[0] * a[1] * C - a[2] * s, a[0] * a[2] * C + a[1] * s,
    a[1] * a[0] * C + a[2] * s, c + a[1] * a[1] * C, a[1] * a[2] * C - a[0] * s,
    a[2] * a[0] * C - a[1] * s, a[2] * a[1] * C + a[0] * s, c + a[2] * a[2] * C];
}
const rotZ = (deg) => { const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a); return [c, -s, 0, s, c, 0, 0, 0, 1]; };

/** A part's map: p -> R (stretch(p - a)) + b, the stretch along the scan bone u (length L) by k. */
function partT(R, a, b, u, L, k) { return { R, a, b, u, L, k: Math.max(0.8, Math.min(1.25, k)) }; }
const mapPoint = (T, x, y, z, out, o) => {
  let qx = x - T.a[0], qy = y - T.a[1], qz = z - T.a[2];
  if (T.u && T.k !== 1) {
    const al = qx * T.u[0] + qy * T.u[1] + qz * T.u[2];
    const e = Math.max(0, Math.min(T.L, al)) * (T.k - 1);
    qx += T.u[0] * e; qy += T.u[1] * e; qz += T.u[2] * e;
  }
  const R = T.R;
  out[o] = R[0] * qx + R[1] * qy + R[2] * qz + T.b[0];
  out[o + 1] = R[3] * qx + R[4] * qy + R[5] * qz + T.b[1];
  out[o + 2] = R[6] * qx + R[7] * qy + R[8] * qz + T.b[2];
};
const mapJ = (T, p) => { const o = [0, 0, 0]; mapPoint(T, p[0], p[1], p[2], o, 0); return o; };

/** Every part's map for one rider pose (rj = riderJoints(pose, opts)). */
export function partMaps(rig, rj) {
  const S = rig.J, T = {};
  const bone = (a, b) => { const d = v3.sub(b, a), L = v3.len(d); return [v3.mul(d, 1 / (L || 1)), L]; };
  // pelvis: tilted part way with the back (as the mannequin's), anchored hip centre to hip centre
  const t0 = rj.t0, pd = v3.norm(v3.lerp(t0, [0, 1, 0], 0.35));
  const Rp = arc([0, 1, 0], pd);
  T[PELVIS] = partT(Rp, S.hipC, rj.hipC, null, 0, 1);
  // trunk: hip centre -> spine middle -> shoulder centre, each stretched to the rider's
  const [uL, LL] = bone(S.hipC, S.mid), [vL, ML] = bone(rj.hipC, rj.pm);
  const RL = mulR(arc(apR(Rp, uL), vL), Rp);
  T[LOWER] = partT(RL, S.hipC, rj.hipC, uL, LL, ML / LL);
  const [uU, LU] = bone(S.mid, S.shC), [vU, MU] = bone(rj.pm, rj.shC);
  const RU = mulR(arc(apR(RL, uU), vU), RL);
  T[UPPER] = partT(RU, S.mid, rj.pm, uU, LU, MU / LU);
  // head: upright, pitched like the mannequin's, carried by the upper trunk at the neck
  T[HEAD] = partT(rotZ(rj.headPitch ?? -12), S.neck, mapJ(T[UPPER], S.neck), null, 0, 1);
  // limbs: proximal from the parent (hip, shoulder) or the rider (knee, ankle, elbow), aimed at the rider's next joint
  const limb = (code, parent, a, end, bEnd, bStart = null) => {
    const P = T[parent];
    const b = bStart ?? mapJ(P, S[a]);
    const [u, L] = bone(S[a], S[end]), [v, M] = bone(b, bEnd);
    T[code] = partT(mulR(arc(apR(P.R, u), v), P.R), S[a], b, u, L, M / L);
  };
  for (const [s, side, th, sk, ft, ua, fa] of [['L', 'L', 5, 6, FOOT_L, 1, 2], ['R', 'R', 7, 8, FOOT_R, 3, 4]]) {
    const R = rj[side];
    limb(th, PELVIS, `hip${s}`, `knee${s}`, R.knee);
    limb(sk, th, `knee${s}`, `ankle${s}`, R.ankle, R.knee);
    limb(ft, sk, `ankle${s}`, `toe${s}`, R.toe, R.ankle);
    limb(ua, UPPER, `shoulder${s}`, `elbow${s}`, R.elbow);
    limb(fa, ua, `elbow${s}`, `wrist${s}`, R.wrist, R.elbow);
  }
  return T;
}

/** World positions of the scan's points on the bike for one rider pose. */
export function poseScanRider(rig, rj, out = new Float32Array(rig.P.length)) {
  const T = partMaps(rig, rj);
  const P = rig.P, from = rig.from, to = rig.to, t = rig.t;
  const a = [0, 0, 0], b = [0, 0, 0];
  for (let k = 0; k < rig.n; k++) {
    const i = k * 3, f = t[k];
    mapPoint(T[to[k]], P[i], P[i + 1], P[i + 2], b, 0);
    if (f >= 1 || from[k] === to[k]) { out[i] = b[0]; out[i + 1] = b[1]; out[i + 2] = b[2]; continue; }
    mapPoint(T[from[k]], P[i], P[i + 1], P[i + 2], a, 0);
    out[i] = a[0] + (b[0] - a[0]) * f; out[i + 1] = a[1] + (b[1] - a[1]) * f; out[i + 2] = a[2] + (b[2] - a[2]) * f;
  }
  return out;
}
