// The 3D bike: buildBike(row, opts) turns one geometry row into a THREE.Group plus the exact 2D points from frame.js.
//
// This is the seam for later parts (rider, cockpit, drivetrain): register a builder with addBikePart(fn) and it is
// called for every bike drawn, current and ghost alike:
//     addBikePart(({ group, P, row, model, mat, ghost, shape, tube, ball, v, along }) => { ...add meshes to group... });
// A part that draws its own wheels or seatpost passes { replaces: (opts) => ['wheels', 'post'] } so they aren't doubled.
// A part may set group.userData.groundY when its wheels move the ground (stage.js puts the grid there).
// P holds the points (bb, htTop, htBot, stTop, rearAxle, frontAxle, crown, steerDown, wheelR, groundY, ...), in mm,
// x forward, y up, z to the rider's RIGHT (the drive side), BB at the origin. Draw from P so parts stay where the
// geometry says. That is the one convention for the whole app (frame.js, fit.js, parts3d.js, the rider): three.js is
// right-handed, so forward (x) x up (y) = +z = the rider's right hand. The default camera views look from +z, so they
// show the drive side with the bike pointing right, the way bikes are photographed.
// shape is the resolved look (see SHAPES below), e.g. shape.post is where the seatpost leaves the frame.
//
// Honesty rule: every point that comes from the chart (BB, head tube top/bottom, axles, seat tube line, wheel size)
// is exact. Tube cross-sections, where the seat stays meet the seat tube, rim depth and the like are illustrative,
// chosen by category (or a model's optional "shape" block) so the bikes read right, not measured.
import * as THREE from 'three';
import { framePoints } from '../frame.js';
import { mats } from './scene.js';

export const v = (p, z = 0) => new THREE.Vector3(p[0], p[1], z);
export const along = (a, b, f) => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
const UP = new THREE.Vector3(0, 1, 0);
const FWD = new THREE.Vector3(1, 0, 0);

// Look per category. profile: round | oval | aero (truncated teardrop). stay: where the seat stays meet the seat tube,
// as a fraction of seat tube length (lower = more dropped). flare: head tube bottom radius factor. rim: rim depth mm.
export const SHAPES = {
  race:      { profile: 'oval', stay: 0.66, flare: 1.0, rim: 38, tube: 1.0 },
  aero:      { profile: 'aero', stay: 0.56, flare: 1.0, rim: 55, tube: 1.0 },
  endurance: { profile: 'round', stay: 0.64, flare: 1.18, rim: 30, tube: 1.04 },
  allroad:   { profile: 'round', stay: 0.62, flare: 1.18, rim: 26, tube: 1.04 },
  gravel:    { profile: 'round', stay: 0.6, flare: 1.22, rim: 24, tube: 1.08 },
  tt:        { profile: 'aero', stay: 0.52, flare: 1.0, rim: 60, tube: 1.0 },
  track:     { profile: 'oval', stay: 0.7, flare: 1.0, rim: 38, tube: 1.0 },
  other:     { profile: 'round', stay: 0.74, flare: 1.0, rim: 24, tube: 1.0 },
};
const BEAD = { '700c': 622, '650b': 584 };

export function shapeFor(model) {
  const base = SHAPES[model?.category] ?? SHAPES.other;
  const wheel = model?.wheel ?? { size: '700c', tire_mm: 25 };
  return { ...base, tire: wheel.tire_mm ?? 25, bead: BEAD[wheel.size] ?? 622, ...(model?.shape ?? {}) };
}

export function tube(group, a, b, r1, r2, mat) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r2, r1, dir.length(), 24, 1), mat);
  mesh.position.copy(a).addScaledVector(dir, 0.5);
  mesh.quaternion.setFromUnitVectors(UP, dir.normalize());
  group.add(mesh);
  return mesh;
}
export function ball(group, p, r, mat) {
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(r, 20, 14), mat);
  mesh.position.copy(p);
  group.add(mesh);
  return mesh;
}

// A tube with a shaped cross-section. prof: { depth, width, tear, face: 'fwd' | 'up' }.
// depth/width scale the radius along the chord and across it; tear makes a Kamm-tail teardrop with its nose
// toward `face` (forward, or up for a top tube that is deeper than it is wide).
function section(n, tear) {
  const pts = [];
  for (let k = 0; k < n; k++) {
    const t = (k / n) * Math.PI * 2;
    let x = Math.cos(t), z = Math.sin(t);
    if (tear) { z *= Math.pow((1 + x) / 2, 0.42) * 1.32; x = Math.max(x, -0.72); }
    pts.push([x, z]);
  }
  return pts;
}
const SECTIONS = { round: section(24, false), tear: section(28, true) };

export function shapedTube(group, a, b, r1, r2, mat, prof) {
  if (!prof || (prof.depth === 1 && prof.width === 1 && !prof.tear)) return tube(group, a, b, r1, r2, mat);
  const d = new THREE.Vector3().subVectors(b, a);
  const L = d.length();
  d.normalize();
  const ref = prof.face === 'up' ? UP : FWD;
  const n = ref.clone().addScaledVector(d, -ref.dot(d));
  if (n.lengthSq() < 1e-6) n.set(0, 0, 1).cross(d);
  n.normalize();
  const zAxis = new THREE.Vector3().crossVectors(n, d);
  const sec = prof.tear ? SECTIONS.tear : SECTIONS.round;
  const N = sec.length;
  const pos = [];
  for (const [y, r] of [[0, r1], [L, r2]]) for (const [x, z] of sec) pos.push(x * r * prof.depth, y, z * r * prof.width);
  pos.push(0, 0, 0, 0, L, 0);  // cap centers
  const idx = [];
  for (let k = 0; k < N; k++) {
    const k2 = (k + 1) % N;
    idx.push(k, N + k, k2, k2, N + k, N + k2);           // side
    idx.push(2 * N, k, k2, 2 * N + 1, N + k2, N + k);    // caps
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.copy(a);
  mesh.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(n, d, zAxis));
  group.add(mesh);
  return mesh;
}

// A wheel: tire as a torus sized from the bead seat and tire width, a rim of the shape's depth, hub and spokes.
function wheel(group, axle, shape, P, mat, ghost) {
  const tireR = shape.tire / 2;
  const beadR = P.wheelR - shape.tire;   // = bead/2 when bb_height matches the wheel; follows the geometry otherwise
  const tire = new THREE.Mesh(new THREE.TorusGeometry(beadR + tireR, tireR, 16, 120), ghost ? mat : mats.tire);
  const w = Math.min(28, 19 + shape.tire * 0.15), rin = beadR - shape.rim;
  const prof = [[rin, -w * 0.28], [rin + 4, -w * 0.45], [beadR + 3, -w / 2], [beadR + 3, w / 2], [rin + 4, w * 0.45], [rin, w * 0.28]];
  const rim = new THREE.Mesh(new THREE.LatheGeometry(prof.map(([r, z]) => new THREE.Vector2(r, z)), 120), ghost ? mat : mats.rim);
  rim.rotation.x = Math.PI / 2;
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(18, 18, 100, 20), ghost ? mat : mats.rim);
  hub.rotation.x = Math.PI / 2;
  for (const m of [tire, rim, hub]) { m.position.set(axle[0], axle[1], 0); group.add(m); }
  if (!ghost) {
    const pts = [];
    for (let k = 0; k < 24; k++) {
      const t = (k / 24) * Math.PI * 2, side = k % 2 ? 1 : -1, t2 = t + side * 0.25;
      pts.push(new THREE.Vector3(axle[0] + 26 * Math.cos(t2), axle[1] + 26 * Math.sin(t2), side * 32),
               new THREE.Vector3(axle[0] + (rin + 2) * Math.cos(t), axle[1] + (rin + 2) * Math.sin(t), 0));
    }
    group.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), mats.spoke));
  }
}

const parts = [];
// replaces(opts) -> names of the builder's own pieces this part draws instead: 'wheels', 'post' (seatpost stub).
export function addBikePart(fn, { replaces = () => [] } = {}) { parts.push({ fn, replaces }); }

// opts: { model, mat, wheels (bool), ghost (bool) }
export function buildBike(row, opts) {
  const { model, mat = mats.frame, wheels = true, ghost = false } = opts;
  const skip = new Set(parts.flatMap((p) => p.replaces(opts)));
  const P = framePoints(row);
  const shape = shapeFor(model);
  const group = new THREE.Group();
  const s = P.steerDown;
  const k = shape.tube;
  const aero = shape.profile === 'aero', oval = shape.profile === 'oval';
  const prof = {
    down: aero ? { depth: 1.55, width: 0.82, tear: true } : oval ? { depth: 1.2, width: 0.95, face: 'up' } : null,
    seat: aero ? { depth: 1.9, width: 0.8, tear: true } : null,
    head: aero ? { depth: 1.45, width: 0.85, tear: true } : null,
    top: aero ? { depth: 1.3, width: 0.85, face: 'up' } : oval ? { depth: 1.12, width: 0.95, face: 'up' } : null,
    stay: aero ? { depth: 1.5, width: 0.75, tear: true } : null,
    fork: aero ? { depth: 1.6, width: 0.75, tear: true } : null,
    post: aero ? { depth: 2.1, width: 0.75, tear: true } : null,
  };
  const ttFront = [P.htTop[0] + s[0] * 20, P.htTop[1] + s[1] * 20];
  const dtFront = [P.htBot[0] - s[0] * 28, P.htBot[1] - s[1] * 28];
  const stLen = row.seat_tube;
  const ttBack = along(P.bb, P.stTop, (stLen - 30) / stLen);
  const ssTop = along(P.bb, P.stTop, Math.min(shape.stay, (stLen - 45) / stLen));
  const post = along(P.bb, P.stTop, (stLen + 140) / stLen);
  shape.post = post; shape.ssTop = ssTop;

  const htCap = v(P.htTop, 0).addScaledVector(new THREE.Vector3(-s[0], -s[1], 0), 14);
  shapedTube(group, htCap, v(P.htBot), 19 * k, 25 * k * shape.flare, mat, prof.head);   // head tube + cap
  shapedTube(group, v(ttBack), v(ttFront), 15 * k, 18 * k, mat, prof.top);              // top tube
  shapedTube(group, v(P.bb), v(dtFront), 25 * k, 22 * k, mat, prof.down);               // down tube
  shapedTube(group, v(P.bb), v(P.stTop), 17 * k, 15 * k, mat, prof.seat);               // seat tube
  if (!skip.has('post')) shapedTube(group, v(P.stTop), v(post), 13, 13, mat, prof.post);  // seatpost stub
  ball(group, v(ttBack), 16 * k, mat); ball(group, v(ttFront), 19 * k, mat); ball(group, v(dtFront), 23 * k * shape.flare, mat);
  ball(group, v(P.stTop), 15 * k, mat);
  tube(group, v(P.bb, -43), v(P.bb, 43), 22, 22, mat);   // BB shell
  const crownZ = Math.max(40, shape.tire / 2 + 20);
  for (const side of [-1, 1]) {
    tube(group, v(P.rearAxle, side * 66), v(P.bb, side * 38), 9 * k, 13 * k, mat);                 // chainstays
    shapedTube(group, v(P.rearAxle, side * 66), v(ssTop, side * 11), 8, 9, mat, prof.stay);      // seat stays
    shapedTube(group, v(P.crown, side * crownZ), v(P.frontAxle, side * 50), 15, 9, mat, prof.fork); // fork blades
    ball(group, v(P.rearAxle, side * 66), 10, mat);
    ball(group, v(P.frontAxle, side * 50), 9, mat);
  }
  ball(group, v(ssTop), 13, mat);
  tube(group, v(P.crown, -crownZ - 2), v(P.crown, crownZ + 2), 17, 17, mat); // fork crown
  ball(group, v(P.crown, -crownZ - 2), 17, mat); ball(group, v(P.crown, crownZ + 2), 17, mat);

  if (wheels && !skip.has('wheels')) for (const axle of [P.rearAxle, P.frontAxle]) wheel(group, axle, shape, P, mat, ghost);
  for (const { fn } of parts) fn({ group, P, row, model, mat, ghost, shape, tube, shapedTube, ball, v, along });
  return { group, P, shape };
}
