// 3D bike parts on a frame from framePoints(): wheels, drivetrain, brakes, cockpit, saddle.
// Same coordinates as frame.js and the viewer (ui/bike.js): mm, x forward, y up, z to the rider's right (drive side),
// BB at the origin. Right-handed: forward x up = +z.
// Crank angle here: 0 = drive arm forward (3 o'clock), turning the way you pedal (clockwise seen from the drive side).
// fit.js counts from the top instead (0 = drive pedal at the top): fit angle = this angle + 90.
//
//   addParts(group, P, row, config, mats) -> { group, points }   build every part, add it to `group`
//   partPoints(P, row, config)            -> points              the same contact points, math only (no meshes)
//   configFor(components, row, choice)    -> config              a full config from components.json + choices
//   partMaterials(colors)                 -> mats                MeshStandardMaterials for the parts
//
// Geometries that don't depend on the frame size (rings, cogs, rims, bars, saddle...) are cached and marked
// geometry.userData.shared = true, so rebuilding every frame while sizes morph only creates Mesh objects.
// A disposer may skip shared geometries (disposing them is harmless too: three.js re-uploads on next use).
import * as THREE from 'three';
import { pitchRadius, wheelRadius, crankLengthFor } from './gears.js';
import { PARTS as FIT_PARTS } from './fit-data.js';

const DEG = Math.PI / 180;
const Y = new THREE.Vector3(0, 1, 0);
const V3 = (x, y, z = 0) => new THREE.Vector3(x, y, z);

// ---------- config ----------
export const DEFAULTS = {
  brand: 'shimano', drive: '2x', frontDerailleur: true,
  rings: [52, 36], cogs: [11, 12, 13, 14, 15, 17, 19, 21, 24, 27, 30, 34],
  gear: { ring: 0, cog: 5 },          // which ring/cog the chain is on (indexes; ring 0 = biggest)
  crank: 172.5, crankAngle: 0,        // crankAngle: degrees clockwise in the drive-side view; 0 = drive arm at 3 o'clock
  qFactor: 148, chainline: 43.5,
  wheel: { bsd: 622, tire: 28, rimDepth: 35, rimWidth: 28, spokes: [24, 24] },
  rotors: [160, 140],                 // [front, rear] mm
  headsetCap: 10, spacers: 15, topCap: 5,
  stem: { length: 100, angle: -6, stackHeight: 40 },
  bar: { width: 420, reach: 80, drop: 125, flare: 0, roll: 0, aero: false, integrated: false },
  saddle: { point: null, height: null, length: 270, width: 136, railToTop: 45, tilt: 0 },  // point: [x, y] top of saddle over the rail clamp; tilt: deg, nose up +
  seatpostAngle: null,                // degrees; defaults to the seat tube angle
  frameZ: { rear: 66, front: 50 },    // half-width of the frame at the rear dropouts / fork ends (frame builder)
  show: { wheels: true, drivetrain: true, brakes: true, cockpit: true, saddle: true },
};

function resolve(config = {}) {
  const c = { ...DEFAULTS, ...config };
  for (const k of ['gear', 'wheel', 'stem', 'bar', 'saddle', 'frameZ', 'show']) c[k] = { ...DEFAULTS[k], ...(config[k] || {}) };
  c.rings = [...c.rings].sort((a, b) => b - a);
  c.cogs = [...c.cogs].sort((a, b) => a - b);
  c.gear.ring = Math.min(c.gear.ring, c.rings.length - 1);
  c.gear.cog = Math.min(c.gear.cog, c.cogs.length - 1);
  return c;
}

// choice: { groupset, rings (array or index into chainrings), cassette (name), crank, fitCrank, gear, crankAngle,
//           rim ('700c'|'650b'), tire, rimDepth ('shallow'|'35'|'45'|'60' or mm), spokes,
//           stem: {length, angle}, spacers, bar: {width, reach, drop, flare}, cockpit (id), cockpitCombo (index),
//           saddle: {point|height}, seatpostAngle }
export function configFor(components, row, choice = {}) {
  const gs = components.groupsets.find((g) => g.id === choice.groupset) ?? components.groupsets[0];
  const rings = Array.isArray(choice.rings) ? choice.rings : gs.chainrings[choice.rings ?? 0];
  const cas = gs.cassettes.find((c) => c.name === choice.cassette) ?? gs.cassettes[0];
  const crank = crankLengthFor(row, components.crank_length_by_size, gs.crank_lengths, choice.crank ?? choice.fitCrank ?? null);
  const rim = components.wheels.rims.find((r) => r.id === (choice.rim ?? '700c')) ?? components.wheels.rims[0];
  const depth = typeof choice.rimDepth === 'number' ? { depth: choice.rimDepth, spokes: [24, 24] }
    : components.wheels.rim_depths.find((r) => r.id === (choice.rimDepth ?? '35')) ?? components.wheels.rim_depths[1];
  const cfg = {
    brand: gs.brand.toLowerCase(), groupset: gs.id, drive: gs.drive, frontDerailleur: gs.front_derailleur,
    rings, cogs: cas.cogs, crank, qFactor: gs.q_factor ?? 148, chainline: gs.chainline ?? 43.5,
    rotors: gs.rotors ?? [160, 140],
    gear: choice.gear ?? { ring: 0, cog: Math.floor(cas.cogs.length / 2) - 1 },
    crankAngle: choice.crankAngle ?? 0,
    wheel: { bsd: rim.bsd, tire: choice.tire ?? 28, rimDepth: depth.depth,
             rimWidth: components.wheels.rim_external_width ?? 28, spokes: choice.spokes ?? depth.spokes },
    spacers: choice.spacers ?? 15,
    headsetCap: choice.headsetCap ?? DEFAULTS.headsetCap,
    stem: { length: 100, angle: -6, stackHeight: components.stems?.stack_height ?? 40, ...(choice.stem || {}) },
    bar: { width: 420, reach: 80, drop: 125, flare: 0, roll: 0, aero: false, integrated: false, ...(choice.bar || {}) },
    saddle: { ...DEFAULTS.saddle, ...(choice.saddle || {}) },
    seatpostAngle: choice.seatpostAngle ?? null,
  };
  const ck = choice.cockpit && components.cockpits.find((k) => k.id === choice.cockpit);
  if (ck) {
    const combo = ck.combos[choice.cockpitCombo ?? Math.floor(ck.combos.length / 2)];
    cfg.stem = { length: combo.length, angle: ck.angle, stackHeight: ck.stack_height ?? 40 };
    cfg.bar = { width: combo.width, reach: ck.reach, drop: ck.drop, flare: ck.flare ?? 0, roll: 0,
                aero: !!ck.aero_tops, integrated: true };
  }
  return cfg;
}

// ---------- materials ----------
export function partMaterials(c = {}) {
  const std = (color, metalness, roughness) => new THREE.MeshStandardMaterial({ color, metalness, roughness });
  return {
    parts: std(c.parts ?? '#2b2c2f', 0.5, 0.42),     // cranks, stem, derailleurs, calipers
    carbon: std(c.carbon ?? '#1f2023', 0.3, 0.3),    // rims, integrated bar, seatpost
    metal: std(c.metal ?? '#c9c9c9', 0.85, 0.3),     // cassette, rotors, chainring teeth
    chain: std(c.chain ?? '#8f8f8f', 0.8, 0.38),
    tire: std(c.tire ?? '#262626', 0, 0.9),
    tape: std(c.tape ?? '#1e1e1e', 0, 0.85),
    hood: std(c.hood ?? '#232323', 0, 0.7),
    saddle: std(c.saddle ?? '#1b1b1b', 0.1, 0.55),
  };
}
let defaultMats = null;

// ---------- geometry helpers ----------
const CACHE = new Map();
function geo(key, make) {
  let g = CACHE.get(key);
  if (!g) { g = make(); g.userData.shared = true; CACHE.set(key, g); }
  return g;
}
function add(parent, g, mat, x = 0, y = 0, z = 0, rz = 0) {
  const m = new THREE.Mesh(g, mat);
  m.position.set(x, y, z);
  m.rotation.z = rz;
  parent.add(m);
  return m;
}
// Cylinder from a to b (Vector3), radius r1 at a, r2 at b.
function rod(parent, a, b, r1, r2, mat, seg = 14) {
  const d = new THREE.Vector3().subVectors(b, a);
  const m = new THREE.Mesh(geo(`cyl:${r1}:${r2}:${seg}`, () => new THREE.CylinderGeometry(r2, r1, 1, seg)), mat);
  m.scale.set(1, d.length(), 1);
  m.position.copy(a).addScaledVector(d, 0.5);
  m.quaternion.setFromUnitVectors(Y, d.normalize());
  parent.add(m);
  return m;
}
// Disc/cylinder whose axis is z (wheels, hubs, BB spindle), from z0 to z1.
function zcyl(parent, x, y, z0, z1, r, mat, seg = 24) {
  const m = new THREE.Mesh(geo(`zcyl:${r}:${seg}`, () => new THREE.CylinderGeometry(r, r, 1, seg).rotateX(Math.PI / 2)), mat);
  m.scale.set(1, 1, Math.abs(z1 - z0));
  m.position.set(x, y, (z0 + z1) / 2);
  parent.add(m);
  return m;
}
// A flat profile (Shape in the side-view XY plane) extruded along z, centered on z = 0.
function extrude(shape, depth, bevel = 0, curveSegments = 12) {
  const g = new THREE.ExtrudeGeometry(shape, { depth, curveSegments, bevelEnabled: bevel > 0, bevelThickness: bevel,
                                               bevelSize: bevel, bevelSegments: 2 });
  g.translate(0, 0, -depth / 2);
  return g;
}
// Rounded box (x length, y height, z depth), centered.
function roundedBox(w, h, d, r) {
  return geo(`rbox:${w}:${h}:${d}:${r}`, () => {
    const s = new THREE.Shape(), x = w / 2 - r, y = h / 2 - r;
    s.moveTo(-x, -y - r); s.lineTo(x, -y - r); s.absarc(x, -y, r, -Math.PI / 2, 0); s.lineTo(x + r, y);
    s.absarc(x, y, r, 0, Math.PI / 2); s.lineTo(-x, y + r); s.absarc(-x, y, r, Math.PI / 2, Math.PI);
    s.lineTo(-x - r, -y); s.absarc(-x, -y, r, Math.PI, Math.PI * 1.5);
    return extrude(s, Math.max(1, d - 2 * Math.min(r, 3)), Math.min(r, 3), 6);
  });
}
// Sprocket/chainring with N teeth around the chain's pitch circle, a center hole, extruded `depth` along z.
function toothed(N, holeR, depth, tip = 3.4, root = 4.0) {
  return geo(`teeth:${N}:${holeR}:${depth}:${tip}:${root}`, () => {
    const rp = pitchRadius(N), step = (2 * Math.PI) / N, s = new THREE.Shape();
    const prof = [[-root, -0.31], [tip * 0.55, -0.18], [tip, -0.07], [tip, 0.07], [tip * 0.55, 0.18], [-root, 0.31], [-root - 0.8, 0.5]];
    for (let i = 0; i < N; i++) {
      for (const [dr, f] of prof) {
        const t = (i + f) * step, r = rp + dr;
        if (i === 0 && f === prof[0][1]) s.moveTo(r * Math.cos(t), r * Math.sin(t));
        else s.lineTo(r * Math.cos(t), r * Math.sin(t));
      }
    }
    s.closePath();
    if (holeR > 0) { const h = new THREE.Path(); h.absarc(0, 0, holeR, 0, Math.PI * 2, true); s.holes.push(h); }
    return extrude(s, depth, 0, 36);
  });
}

// ---------- points (math only) ----------
// Where the palm rests on the hood, bar-local (x fwd, y up). The same point fit.js cockpit() uses (fit-data.js PARTS
// hood_ahead / hood_up), so the Fit tab, the Parts tab readout and the rider's hands all agree.
const HOOD = (bar) => [bar.reach + FIT_PARTS.hood_ahead, FIT_PARTS.hood_up];
const DROPS = (bar) => [bar.reach - 62, -bar.drop];
const flareZ = (bar, y) => Math.max(0, -y - 25) * Math.tan((bar.flare || 0) * DEG);

export function partPoints(P, row, config = {}) {
  const c = resolve(config);
  const hta = row.head_tube_angle * DEG, sta = row.seat_tube_angle * DEG;
  const up = [-Math.cos(hta), Math.sin(hta)], fwd = [Math.sin(hta), Math.cos(hta)];
  const steer = (t) => [P.htTop[0] + up[0] * t, P.htTop[1] + up[1] * t];
  const t0 = c.headsetCap + c.spacers, sh = c.stem.stackHeight;
  const stemCenter = steer(t0 + sh / 2);
  const a = c.stem.angle * DEG;
  const dir = [fwd[0] * Math.cos(a) + up[0] * Math.sin(a), fwd[1] * Math.cos(a) + up[1] * Math.sin(a)];
  const clamp = [stemCenter[0] + dir[0] * c.stem.length, stemCenter[1] + dir[1] * c.stem.length];
  const roll = (c.bar.roll || 0) * DEG, hw = c.bar.width / 2;
  const bar = ([x, y]) => [clamp[0] + x * Math.cos(roll) - y * Math.sin(roll), clamp[1] + x * Math.sin(roll) + y * Math.cos(roll)];
  const hood = HOOD(c.bar), drop = DROPS(c.bar);
  const hoods = bar(hood), drops = bar(drop);
  const hz = hw + flareZ(c.bar, hood[1]), dz = hw + flareZ(c.bar, drop[1]);

  const phi = -c.crankAngle * DEG, L = c.crank;
  const pr = [L * Math.cos(phi), L * Math.sin(phi)];
  const pz = c.qFactor / 2 + 54;

  const u = [-Math.cos(sta), Math.sin(sta)];
  const sHeight = c.saddle.height ?? row.seat_tube + 200;
  const saddle = c.saddle.point ? [...c.saddle.point] : [u[0] * sHeight, u[1] * sHeight];
  const R = wheelRadius(c.wheel.bsd, c.wheel.tire);
  const groundY = P.rearAxle[1] - R;
  return {
    bb: [0, 0, 0],
    pedalR: [pr[0], pr[1], pz], pedalL: [-pr[0], -pr[1], -pz],     // pedal body centers (cleat), spindle axis
    crankR: [pr[0], pr[1], c.qFactor / 2], crankL: [-pr[0], -pr[1], -c.qFactor / 2],
    saddle: [saddle[0], saddle[1], 0],
    // nose and tail turn with the tilt (about the saddle point, where the height is measured)
    saddleNose: tiltAbout(saddle, [c.saddle.length * 0.54, -4], c.saddle.tilt),
    saddleTail: tiltAbout(saddle, [-c.saddle.length * 0.46, 6], c.saddle.tilt),
    steererTop: [...steer(t0 + sh + c.topCap), 0],
    stemCenter: [...stemCenter, 0],
    barClamp: [...clamp, 0],
    hoods: [...hoods, 0], hoodsR: [...hoods, hz], hoodsL: [...hoods, -hz],
    drops: [...drops, 0], dropsR: [...drops, dz], dropsL: [...drops, -dz],
    tops: [...clamp, 0], topsR: [...clamp, hw * 0.55], topsL: [...clamp, -hw * 0.55],
    wheelRadius: R, groundY, bbHeight: -groundY,
    rearContact: [P.rearAxle[0], groundY, 0], frontContact: [P.frontAxle[0], groundY, 0],
    crank: c.crank, crankAngle: c.crankAngle,
  };
}

// ---------- wheels ----------
function rimGeo(bsd, depth, width) {
  return geo(`rim:${bsd}:${depth}:${width}`, () => {
    const bs = bsd / 2, w = width / 2, inner = bs + 4 - depth;
    const prof = [[bs + 4.5, -w + 1.2], [bs + 1, -w], [bs - depth * 0.3, -w - 0.4], [bs - depth * 0.65, -w * 0.86],
                  [inner + 5, -w * 0.5], [inner, 0], [inner + 5, w * 0.5], [bs - depth * 0.65, w * 0.86],
                  [bs - depth * 0.3, w + 0.4], [bs + 1, w], [bs + 4.5, w - 1.2]];
    return new THREE.LatheGeometry(prof.map(([r, z]) => new THREE.Vector2(r, z)), 96).rotateX(Math.PI / 2);
  });
}
function tireGeo(bsd, width) {
  return geo(`tire:${bsd}:${width}`, () => {
    const h = width, r0 = bsd / 2 + h / 2 + 0.5, pts = [];
    for (let i = 0; i <= 22; i++) {
      const t = -Math.PI * 0.8 + (i / 22) * Math.PI * 1.6;
      pts.push(new THREE.Vector2(r0 + (h / 2) * Math.cos(t), (width / 2) * Math.sin(t)));
    }
    return new THREE.LatheGeometry(pts, 120).rotateX(Math.PI / 2);
  });
}
function rotorGeo(d) {
  return geo(`rotor:${d}`, () => {
    const R = d / 2, s = new THREE.Shape();
    s.absarc(0, 0, R, 0, Math.PI * 2, false);
    const hole = new THREE.Path(); hole.absarc(0, 0, R - 16, 0, Math.PI * 2, true); s.holes.push(hole);
    for (let i = 0; i < 18; i++) {           // cooling holes in the braking track
      const t = (i / 18) * Math.PI * 2, h = new THREE.Path();
      h.absarc((R - 8) * Math.cos(t), (R - 8) * Math.sin(t), 2.2, 0, Math.PI * 2, true); s.holes.push(h);
    }
    return extrude(s, 1.8, 0, 48);
  });
}
function rotorSpiderGeo(d) {
  return geo(`rotorspider:${d}`, () => {
    const R = d / 2 - 14, s = new THREE.Shape(), n = 6;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2, b = a + Math.PI / n;
      const p = (r, t) => [r * Math.cos(t), r * Math.sin(t)];
      if (i === 0) s.moveTo(...p(22, a - 0.25)); else s.lineTo(...p(22, a - 0.25));
      s.lineTo(...p(R, a - 0.12)); s.lineTo(...p(R, a + 0.12)); s.lineTo(...p(22, a + 0.25)); s.lineTo(...p(20, b));
    }
    s.closePath();
    const h = new THREE.Path(); h.absarc(0, 0, 14, 0, Math.PI * 2, true); s.holes.push(h);
    return extrude(s, 2.5, 0, 12);
  });
}

function addWheel(g, axle, rear, c, M, P) {
  const [ax, ay] = axle, w = c.wheel;
  const R = wheelRadius(w.bsd, w.tire);
  add(g, rimGeo(w.bsd, w.rimDepth, w.rimWidth), M.carbon, ax, ay);
  add(g, tireGeo(w.bsd, w.tire), M.tire, ax, ay);
  const fz = rear ? c.frameZ.rear : c.frameZ.front;
  const fl = rear ? { L: -34, R: 19 } : { L: -32, R: 30 };
  // hub, flanges, thru axle
  zcyl(g, ax, ay, -fz + 2, fz - 2, 13, M.parts, 20);
  zcyl(g, ax, ay, fl.L - 1.5, fl.L + 1.5, 24, M.parts, 24);
  zcyl(g, ax, ay, fl.R - 1.5, fl.R + 1.5, 24, M.parts, 24);
  zcyl(g, ax, ay, -fz - 8, fz + 8, 7, M.metal, 12);
  // spokes: two-cross, alternating flanges
  const n = rear ? w.spokes[1] : w.spokes[0];
  const rimIn = w.bsd / 2 + 4 - w.rimDepth + 3;
  const inst = new THREE.InstancedMesh(geo('spoke', () => new THREE.CylinderGeometry(1, 1, 1, 5)), M.metal, n);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), a = V3(0, 0), b = V3(0, 0), d = V3(0, 0);
  for (let i = 0; i < n; i++) {
    const side = i % 2 ? fl.L : fl.R;
    const t = (i / n) * Math.PI * 2;
    const lead = Math.floor(i / 2) % 2 ? 1 : -1;
    const th = t + lead * ((2 * 720) / n) * DEG;
    a.set(ax + 22 * Math.cos(th), ay + 22 * Math.sin(th), side);
    b.set(ax + rimIn * Math.cos(t), ay + rimIn * Math.sin(t), side > 0 ? 1.5 : -1.5);
    d.subVectors(b, a);
    q.setFromUnitVectors(Y, d.clone().normalize());
    m4.compose(a.clone().addScaledVector(d, 0.5), q, V3(1, d.length(), 1));
    inst.setMatrixAt(i, m4);
  }
  g.add(inst);
  return R;
}

// ---------- brakes ----------
function addBrake(g, axle, d, z, angleDeg, M) {
  const [ax, ay] = axle, R = d / 2;
  add(g, rotorGeo(d), M.metal, ax, ay, z).userData.part = 'rotor';
  add(g, rotorSpiderGeo(d), M.parts, ax, ay, z);
  const t = angleDeg * DEG;
  add(g, roundedBox(58, 24, 30, 7), M.parts, ax + (R - 5) * Math.cos(t), ay + (R - 5) * Math.sin(t), z - 3, t + Math.PI / 2);
}

// ---------- drivetrain ----------
// Chain path around circles in travel order: {c: [x, y], r, s}, s = +1 counterclockwise, -1 clockwise.
function beltPath(circles) {
  const n = circles.length, tang = [];
  for (let i = 0; i < n; i++) {
    const A = circles[i], B = circles[(i + 1) % n];
    const D = [B.c[0] - A.c[0], B.c[1] - A.c[1]], dist = Math.hypot(...D), phi = Math.atan2(D[1], D[0]);
    const k = B.s * B.r - A.s * A.r, al = Math.acos(Math.max(-1, Math.min(1, k / dist)));
    for (const psi of [phi + al, phi - al]) {
      const nn = [Math.cos(psi), Math.sin(psi)], dd = [nn[1], -nn[0]];
      if (D[0] * dd[0] + D[1] * dd[1] > 0) {
        tang.push([[A.c[0] - A.s * A.r * nn[0], A.c[1] - A.s * A.r * nn[1]],
                   [B.c[0] - B.s * B.r * nn[0], B.c[1] - B.s * B.r * nn[1]]]);
        break;
      }
    }
  }
  const pts = [];
  for (let i = 0; i < n; i++) {
    const C = circles[i], pin = tang[(i - 1 + n) % n][1], pout = tang[i][0];
    const t0 = Math.atan2(pin[1] - C.c[1], pin[0] - C.c[0]), t1 = Math.atan2(pout[1] - C.c[1], pout[0] - C.c[0]);
    let sweep = t1 - t0;
    if (C.s > 0) { while (sweep < 0) sweep += 2 * Math.PI; } else { while (sweep > 0) sweep -= 2 * Math.PI; }
    const steps = Math.max(2, Math.ceil(Math.abs(sweep) * C.r / 4));
    for (let j = 0; j <= steps; j++) {
      const t = t0 + (sweep * j) / steps;
      pts.push([C.c[0] + C.r * Math.cos(t), C.c[1] + C.r * Math.sin(t)]);
    }
    pts.push(pout);
  }
  return pts;
}
// Resample a closed polyline every `step` mm.
function resample(pts, step) {
  const out = [];
  let carry = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    let t = carry;
    while (t < len) { out.push([a[0] + ((b[0] - a[0]) * t) / len, a[1] + ((b[1] - a[1]) * t) / len]); t += step; }
    carry = t - len;
  }
  return out;
}

function addChain(g, path, zAt, M) {
  const rollers = resample(path, 12.7), n = rollers.length;
  const plates = new THREE.InstancedMesh(geo('unitbox', () => new THREE.BoxGeometry(1, 1, 1)), M.chain, n * 2);
  const pins = new THREE.InstancedMesh(geo('roller', () => new THREE.CylinderGeometry(3.9, 3.9, 1, 8).rotateX(Math.PI / 2)), M.parts, n);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), Z = V3(0, 0, 1);
  for (let i = 0; i < n; i++) {
    const a = rollers[i], b = rollers[(i + 1) % n];
    const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], z = zAt(mid[0]);
    q.setFromAxisAngle(Z, Math.atan2(b[1] - a[1], b[0] - a[0]));
    const outer = i % 2 === 0, half = outer ? 4.9 : 3.7, len = outer ? 18 : 16, h = outer ? 7.4 : 6.8;
    for (const [k, sgn] of [[0, 1], [1, -1]]) {
      m4.compose(V3(mid[0], mid[1], z + sgn * half), q, V3(len, h, 1.1));
      plates.setMatrixAt(i * 2 + k, m4);
    }
    m4.compose(V3(a[0], a[1], zAt(a[0])), q, V3(1, 1, outer ? 9.6 : 7.4));
    pins.setMatrixAt(i, m4);
  }
  g.add(plates, pins);
  return n;
}

function crankArmGeo(L) {
  return geo(`crankarm:${L}`, () => {
    const s = new THREE.Shape(), r0 = 20, r1 = 12;
    s.moveTo(0, -r0); s.lineTo(L, -r1); s.absarc(L, 0, r1, -Math.PI / 2, Math.PI / 2); s.lineTo(0, r0);
    s.absarc(0, 0, r0, Math.PI / 2, Math.PI * 1.5);
    return extrude(s, 10, 3, 10);
  });
}
function spiderArmGeo(len) {
  return geo(`spiderarm:${len}`, () => {
    const s = new THREE.Shape();
    s.moveTo(0, -13); s.lineTo(len, -6.5); s.absarc(len, 0, 6.5, -Math.PI / 2, Math.PI / 2); s.lineTo(0, 13); s.closePath();
    return extrude(s, 5, 1.5, 8);
  });
}
function pedalGeo() {
  return geo('pedal', () => {
    // top-view outline (x forward, y = lateral), extruded down, then laid flat
    const s = new THREE.Shape();
    s.moveTo(48, 0); s.quadraticCurveTo(46, 22, 20, 31); s.lineTo(-28, 33); s.quadraticCurveTo(-40, 33, -40, 20);
    s.lineTo(-40, -20); s.quadraticCurveTo(-40, -33, -28, -33); s.lineTo(20, -31); s.quadraticCurveTo(46, -22, 48, 0);
    const g = new THREE.ExtrudeGeometry(s, { depth: 10, bevelEnabled: true, bevelThickness: 3, bevelSize: 3, bevelSegments: 2, curveSegments: 8 });
    return g.rotateX(Math.PI / 2).translate(0, 8, 0);
  });
}

function addDrivetrain(g, P, c, M) {
  const L = c.crank, phi = -c.crankAngle * DEG, two = c.rings.length > 1;
  const zBig = two ? c.chainline + 3.6 : c.chainline, zSmall = c.chainline - 3.6;
  // chainrings (big ring is a wide band like a hollow road ring; small ring sits inside it)
  c.rings.forEach((t, i) => {
    const rp = pitchRadius(t);
    const hole = i === 0 ? Math.max(rp - 30, 60) : Math.max(rp - 14, 50);
    add(g, toothed(t, hole, 3.6), i === 0 ? M.parts : M.metal, 0, 0, i === 0 ? zBig : zSmall, phi).userData.part = 'chainring';
  });
  // spider + crank arms + spindle + pedals
  const zSpider = two ? c.chainline : c.chainline + 2;
  const sp = 4;
  const bigHole = Math.max(pitchRadius(c.rings[0]) - 30, 60);
  for (let i = 0; i < sp; i++) add(g, spiderArmGeo(two ? bigHole + 4 : Math.max(58, pitchRadius(c.rings[0]) - 14)), M.parts, 0, 0, zSpider + 1, phi + (i + 0.5) * (Math.PI / 2));
  zcyl(g, 0, 0, zSpider - 2, zSpider + 6, 30, M.parts, 28);
  const zArm = c.qFactor / 2 - 11;
  add(g, crankArmGeo(L), M.parts, 0, 0, zArm, phi);
  add(g, crankArmGeo(L), M.parts, 0, 0, -zArm, phi + Math.PI);
  zcyl(g, 0, 0, -zArm, zArm, 12, M.metal, 16);
  for (const s of [1, -1]) {
    const x = s * L * Math.cos(phi), y = s * L * Math.sin(phi), z0 = s * (c.qFactor / 2 - 2), zc = s * (c.qFactor / 2 + 54);
    zcyl(g, x, y, z0, zc, 5.5, M.metal, 10);
    add(g, pedalGeo(), M.parts, x + 6, y - 2, zc);
  }

  // cassette
  const [ax, ay] = P.rearAxle, n = c.cogs.length, pitch = 3.8;
  const zCog = (i) => c.chainline + ((n - 1) / 2 - i) * pitch;
  c.cogs.forEach((t, i) => add(g, toothed(t, 17, 1.7, 2.6, 2.8), M.metal, ax, ay, zCog(i), i * 0.3));
  zcyl(g, ax, ay, zCog(n - 1) - 3, zCog(0) + 2, 17, M.parts, 16);   // lockring / freehub

  // rear derailleur: guide pulley set by the biggest cog, tension pulley hanging forward on the cage
  const ring = c.rings[c.gear.ring], cog = c.cogs[c.gear.cog];
  const rRing = pitchRadius(ring), rCog = pitchRadius(cog), rMax = pitchRadius(c.cogs[n - 1]), rPul = pitchRadius(11);
  const zc = zCog(c.gear.cog), zr = c.gear.ring === 0 ? zBig : zSmall;
  const G = [ax - 14, ay - rMax - rPul - 6];
  const cage = 72, ca = (18 + 14 * (1 - c.gear.cog / (n - 1))) * DEG;
  const Lp = [G[0] + cage * Math.sin(ca), G[1] - cage * Math.cos(ca)];
  for (const p of [G, Lp]) {
    add(g, toothed(11, 4, 6, 2.6, 2.6), M.parts, p[0], p[1], zc);
    zcyl(g, p[0], p[1], zc - 7, zc + 7, 4, M.metal, 10);
  }
  const plate = (r0, r1) => geo(`cage:${r0}:${r1}:${cage}`, () => {
    const s = new THREE.Shape();
    s.absarc(0, 0, r0, Math.PI, 0, true); s.lineTo(r1, -cage); s.absarc(0, -cage, r1, 0, Math.PI, true); s.closePath();
    return extrude(s, 2.6, 1, 12);
  });
  const outer = add(g, plate(14, 16), M.parts, G[0], G[1], zc + 8.5, ca);
  add(g, plate(12, 13), M.parts, G[0], G[1], zc - 8.5, ca);
  // body: B-knuckle on the hanger behind/below the axle, parallelogram angled down and back to the cage pivot
  const B = [ax - 6, ay - 24], Pk = [G[0] - 16, G[1] + 12];
  const zb = c.frameZ.rear + 8, zp = Math.max(zc + 14, zb - 12);
  const blen = Math.hypot(Pk[0] - B[0], Pk[1] - B[1]);
  add(g, roundedBox(blen + 20, 26, 18, 8), M.parts, (B[0] + Pk[0]) / 2, (B[1] + Pk[1]) / 2, (zb + zp) / 2 + 2,
      Math.atan2(Pk[1] - B[1], Pk[0] - B[0]));
  zcyl(g, B[0], B[1], zb - 12, zb + 8, 14, M.parts, 18);
  zcyl(g, Pk[0], Pk[1], zc + 6, zp + 10, 13, M.parts, 18);
  rod(g, V3(Pk[0], Pk[1], zc + 9), V3(G[0], G[1], zc + 9), 9, 9, M.parts, 10);
  outer.userData.part = 'rd';

  // chain: ring (cw) -> bottom run -> tension pulley (cw) -> guide pulley (ccw) -> cog (cw) -> top run
  const path = beltPath([
    { c: [0, 0], r: rRing, s: -1 }, { c: Lp, r: rPul, s: -1 }, { c: G, r: rPul, s: 1 }, { c: [ax, ay], r: rCog, s: -1 }]);
  const zAt = (x) => zc + (zr - zc) * Math.max(0, Math.min(1, (x - ax) / (0 - ax)));
  addChain(g, path, zAt, M);

  // front derailleur (2x): curved cage over the big ring at the seat tube, motor body on the seat tube
  if (two && c.frontDerailleur) {
    const st = Math.PI - P.sta;                     // seat tube direction angle in the side view
    const a0 = st - 0.32, a1 = st + 0.22, r0 = rRing + 6;
    const fdPlate = (h, k) => geo(`fd:${ring}:${h}:${k}`, () => {
      const s = new THREE.Shape();
      s.absarc(0, 0, r0 + h, a0, a1, false); s.absarc(0, 0, r0, a1, a0, true); s.closePath();
      return extrude(s, 2.4, 0.8, 16);
    });
    add(g, fdPlate(20, 1), M.parts, 0, 0, zBig + 8);
    add(g, fdPlate(10, 2), M.parts, 0, 0, zSmall - 7);
    const bodyR = r0 + 36, bx = bodyR * Math.cos(st + 0.05), by = bodyR * Math.sin(st + 0.05);
    const body = add(g, roundedBox(34, 44, 30, 7), M.parts, bx, by, 22, st - Math.PI / 2);
    body.userData.part = 'fd';
    rod(g, V3(bx, by, 30), V3((r0 + 14) * Math.cos(st - 0.1), (r0 + 14) * Math.sin(st - 0.1), zBig + 8), 6, 5, M.parts, 10);
  }
  return { zBig, zSmall, zCog, G, Lp };
}

// ---------- cockpit ----------
function barCurve(b, side) {
  const hw = b.width / 2, R = b.reach, D = b.drop, rc = Math.min(40, R - 34);
  const pts = [];
  for (let i = 0; i <= 6; i++) pts.push([0, 0, (hw - rc) * (i / 6)]);
  for (let i = 1; i <= 6; i++) {                                    // top-view corner from the tops to the ramps
    const f = (i / 6) * (Math.PI / 2);
    pts.push([rc - rc * Math.cos(f), 0, hw - rc + rc * Math.sin(f)]);
  }
  const prof = [[R - 26, -9], [R - 8, -26], [R, -D * 0.42], [R - 5, -D * 0.64], [R - 21, -D * 0.84],
                [R - 46, -D * 0.97], [R - 74, -D], [R - 120, -D + 2], [R - 162, -D + 5]];
  for (const [x, y] of prof) pts.push([x, y, hw + flareZ(b, y)]);
  return new THREE.CatmullRomCurve3(pts.map(([x, y, z]) => V3(x, y, side * z)), false, 'centripetal');
}
function hoodGeo(b) {
  return geo(`hood:${b.reach}`, () => {
    const R = b.reach, s = new THREE.Shape();
    s.moveTo(R - 34, -6);
    s.quadraticCurveTo(R - 8, 9, R + 20, 10);
    s.quadraticCurveTo(R + 34, 10, R + 40, 21);   // horn
    s.quadraticCurveTo(R + 47, 23, R + 47, 13);
    s.lineTo(R + 42, -6);
    s.quadraticCurveTo(R + 30, -28, R + 6, -30);
    s.quadraticCurveTo(R - 18, -22, R - 34, -6);
    return extrude(s, 18, 4, 10);
  });
}
function leverGeo(b) {
  return geo(`lever:${b.reach}:${b.drop}`, () => {
    const R = b.reach, D = b.drop, s = new THREE.Shape();
    s.moveTo(R + 42, -4);
    s.quadraticCurveTo(R + 38, -D * 0.6, R + 12, -D * 0.92);
    s.lineTo(R + 3, -D * 0.9);
    s.quadraticCurveTo(R + 25, -D * 0.6, R + 28, -12);
    s.closePath();
    return extrude(s, 7, 2, 10);
  });
}

function addCockpit(g, P, row, c, M, pts) {
  const hta = row.head_tube_angle * DEG, up = V3(-Math.cos(hta), Math.sin(hta));
  const at = (t) => V3(P.htTop[0], P.htTop[1]).addScaledVector(up, t);
  const sh = c.stem.stackHeight, t0 = c.headsetCap + c.spacers;
  rod(g, at(-2), at(c.headsetCap), 20, 18.5, M.parts, 24);                      // headset top cover
  let t = c.headsetCap;                                                         // spacers, 10 mm then 5 mm pieces
  while (t < t0 - 0.1) {
    const h = Math.min(t0 - t, t0 - t >= 10 ? 10 : 5);
    rod(g, at(t + 0.4), at(t + h - 0.4), 17.5, 17.5, M.carbon, 24);
    t += h;
  }
  rod(g, at(t0 - 0.4), at(t0 + sh), 19.5, 19.5, M.parts, 24);                   // stem steerer clamp
  rod(g, at(t0 + sh), at(t0 + sh + c.topCap), 17, 15, M.parts, 24);             // top cap
  const S = V3(...pts.stemCenter), C = V3(...pts.barClamp);
  const stem = rod(g, S, C, 17, 15, c.bar.integrated ? M.carbon : M.parts, 16);
  if (c.bar.integrated) stem.scale.z = 1.5;
  const barG = new THREE.Group();
  barG.position.copy(C);
  barG.rotation.z = (c.bar.roll || 0) * DEG;
  g.add(barG);
  const b = c.bar, key = `${b.width}:${b.reach}:${b.drop}:${b.flare}`;
  const hz = b.width / 2 + flareZ(b, -10);
  for (const side of [1, -1]) {
    barG.add(new THREE.Mesh(geo(`bar:${key}:${side}`, () => new THREE.TubeGeometry(barCurve(b, side), 90, 12.5, 10, false)),
                            b.integrated ? M.carbon : M.tape));
    add(barG, hoodGeo(b), M.hood, 0, 0, side * hz);
    add(barG, leverGeo(b), M.parts, 0, 0, side * hz);
  }
  if (b.aero) {
    const hw = b.width / 2 - Math.min(40, b.reach - 34);
    const wing = add(barG, geo(`wing:${hw}`, () => new THREE.CylinderGeometry(16, 16, 2 * hw, 20).rotateX(Math.PI / 2)), M.carbon, 10, 2);
    wing.scale.set(1.9, 0.6, 1);
  } else {
    zcyl(barG, 0, 0, -26, 26, 16.2, M.tape, 20);                               // 31.8 clamp area
    add(barG, roundedBox(28, 44, 50, 6), M.parts, 4, 0, 0);                    // stem faceplate
  }
}

// ---------- saddle + seatpost ----------
function tiltAbout(p, [dx, dy], deg = 0) {
  const a = (deg || 0) * DEG;
  return [p[0] + dx * Math.cos(a) - dy * Math.sin(a), p[1] + dx * Math.sin(a) + dy * Math.cos(a), 0];
}
function saddleGeo(len, width = 136) {
  return geo(`saddle:${len}:${width}`, () => {
    const k = len / 270, w = width / 136, s = new THREE.Shape();
    const half = [[145, 0], [138, 15], [95, 20], [45, 28], [-10, 48], [-70, 68], [-112, 68], [-125, 50], [-128, 0]];
    s.moveTo(half[0][0] * k, 0);
    s.splineThru(half.slice(1).map(([x, y]) => new THREE.Vector2(x * k, y * w)));
    s.splineThru(half.slice(0, -1).reverse().map(([x, y]) => new THREE.Vector2(x * k, -y * w)));
    const g = new THREE.ExtrudeGeometry(s, { depth: 8, bevelEnabled: true, bevelThickness: 7, bevelSize: 6, bevelSegments: 3, curveSegments: 6 });
    g.rotateX(Math.PI / 2).translate(0, -7, 0);                             // top surface at y = 0, laid flat
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {                                     // kick up at the tail, dip at the nose
      const x = p.getX(i) / k;
      p.setY(i, p.getY(i) + (x < -40 ? (x + 40) ** 2 * 0.0011 : 0) - (x > 90 ? (x - 90) * 0.07 : 0));
    }
    g.computeVertexNormals();
    return g;
  });
}

function addSaddle(g, P, row, c, M, pts) {
  const spa = (c.seatpostAngle ?? row.seat_tube_angle) * DEG, u = V3(-Math.cos(spa), Math.sin(spa));
  const [sx, sy] = pts.saddle, rail = [sx, sy - c.saddle.railToTop];
  const headY = rail[1] - 6, tH = headY / u.y;
  const H = V3(0, 0).addScaledVector(u, tH);
  rod(g, V3(0, 0).addScaledVector(u, row.seat_tube - 70), H, 13.6, 13.6, M.carbon, 18);
  // clamp head (spans any setback between the post line and the rail clamp)
  rod(g, V3(Math.min(H.x, rail[0]) - 18, headY + 2, 0), V3(Math.max(H.x, rail[0]) + 18, headY + 2, 0), 9, 9, M.parts, 12);
  // saddle and rails tilt together about the saddle point (the clamp head stays level on the post)
  const top = new THREE.Group();
  top.position.set(sx, sy, 0);
  top.rotation.z = (c.saddle.tilt || 0) * DEG;
  g.add(top);
  const r0 = [rail[0] - sx, rail[1] - sy];
  for (const s of [1, -1]) {                                              // rails
    const z = s * 21;
    rod(top, V3(r0[0] - 62, r0[1] + 4, z), V3(r0[0] + 50, r0[1] + 4, z), 3.5, 3.5, M.metal, 8);
    rod(top, V3(r0[0] - 62, r0[1] + 4, z), V3(r0[0] - 88, -8, z * 1.6), 3.5, 3.5, M.metal, 8);
    rod(top, V3(r0[0] + 50, r0[1] + 4, z), V3(r0[0] + 96, -8, z * 0.5), 3.5, 3.5, M.metal, 8);
  }
  add(top, saddleGeo(c.saddle.length, c.saddle.width), M.saddle, 0, 0, 0);
}

// ---------- everything ----------
export function addParts(group, P, row, config = {}, mats = {}) {
  const c = resolve(config);
  defaultMats ??= partMaterials();
  const M = { ...defaultMats, ...mats };
  P = { ...P, sta: row.seat_tube_angle * DEG };
  const pts = partPoints(P, row, c);
  const g = new THREE.Group();
  g.name = 'parts';
  if (c.show.wheels) {
    addWheel(g, P.rearAxle, true, c, M, P);
    addWheel(g, P.frontAxle, false, c, M, P);
  }
  if (c.show.brakes) {
    const toBB = Math.atan2(-P.rearAxle[1], -P.rearAxle[0]) / DEG;
    const fork = Math.atan2(P.crown[1] - P.frontAxle[1], P.crown[0] - P.frontAxle[0]) / DEG;
    addBrake(g, P.rearAxle, c.rotors[1], -(c.frameZ.rear - 13), toBB + 24, M);
    addBrake(g, P.frontAxle, c.rotors[0], -(c.frameZ.front - 12), fork + 48, M);
  }
  if (c.show.drivetrain) addDrivetrain(g, P, c, M);
  if (c.show.cockpit) addCockpit(g, P, row, c, M, pts);
  if (c.show.saddle) addSaddle(g, P, row, c, M, pts);
  group.add(g);
  return { group: g, points: pts };
}
