// A synthetic "phone scan" of a standing person with known dimensions, for the tests and the "Try a sample body"
// button. Surface points only (like a real scan), arms held 40° out, on a floor, with a stool next to them, turned
// by a random angle and exported in metres with Y up (what the iPhone scanning apps write).
//
//   sampleBody(opts) -> { positions: Float32Array (metres, Y up), colors: Uint8Array rgb, triangles: null, truth }
//   (skin, a blue T-shirt, dark shorts, a black watch on the left wrist, hair; grey floor, wooden stool)
//   writePly(positions) / writeObj(positions) -> ArrayBuffer (binary PLY / OBJ text), for parser tests
//
// The watch on the left wrist lets a test tell left from right (a mirrored scan would put it on the right).
// opts: { height = 1780, yaw = 0.6 (radians), seed = 7, floor = true, clutter = true, upZ = false, density = 1 }

export function sampleBody(opts = {}) {
  const H = opts.height ?? 1780, yaw = opts.yaw ?? 0.6, density = opts.density ?? 1;
  let seed = opts.seed ?? 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const k = H / 1780;
  const prims = [];   // { kind: 'ell', c, r, rgb } | { kind: 'cap', a, b, ra, rb, rgb }
  const SKIN = [214, 170, 140], SHIRT = [52, 92, 160], SHORTS = [38, 38, 44], WATCH = [20, 20, 20], HAIR = [70, 48, 32];
  let rgb = SKIN;
  const ell = (c, r) => prims.push({ kind: 'ell', c: c.map((v) => v * k), r: r.map((v) => v * k), rgb });
  const cap = (a, b, ra, rb) => prims.push({ kind: 'cap', a: a.map((v) => v * k), b: b.map((v) => v * k), ra: ra * k, rb: rb * k, rgb });

  // canonical frame: y up, z forward, x = the person's left
  for (const s of [1, -1]) {
    ell([s * 92, 32, 62], [44, 32, 138]);                        // foot: heel at z -76, toe at z 200 (276 mm)
    cap([s * 92, 62, 0], [s * 94, 150, 2], 33, 38);             // ankle -> lower shin (narrowest ~ y 62-80)
    cap([s * 94, 150, 2], [s * 95, 360, -4], 38, 56);           // shin -> calf
    cap([s * 95, 360, -4], [s * 95, 507, 0], 56, 44);           // calf -> knee (knee narrowest at 507 = 0.285 H)
    cap([s * 95, 507, 0], [s * 96, 700, 0], 44, 66);            // knee -> thigh
    rgb = SHORTS;
    cap([s * 96, 700, 0], [s * 98, 900, 0], 66, 82);            // upper thigh: inner edge x = 16 at the top
    rgb = SHIRT;
    // arm: shoulder joint, 40° out from vertical
    const sh = [s * 196, 1428, 0];
    const dir = [s * Math.sin(40 * Math.PI / 180), -Math.cos(40 * Math.PI / 180), 0];
    const at = (d) => sh.map((v, i) => v + dir[i] * d);
    cap(sh, at(140), 48, 44);                                    // short sleeve
    rgb = SKIN;
    cap(at(140), at(331), 44, 38);                               // upper arm (0.186 H)
    cap(at(331), at(500), 38, 40);                               // forearm, thick part
    cap(at(500), at(591), 40, 26);                               // forearm -> wrist at 591 (0.146 H)
    cap(at(600), at(700), 30, 30);                               // fist
    rgb = SHIRT;
    ell([s * 200, 1446, -5], [58, 40, 60]);                      // deltoid / shoulder cap
    rgb = WATCH;
    if (s === 1) ell(at(560).map((v, i) => v / k + (i === 2 ? 30 : 0)), [30, 30, 22]);  // a watch on the LEFT wrist
    rgb = SKIN;
  }
  rgb = SHORTS;
  ell([0, 975, 0], [170, 140, 112]);                              // pelvis: bottom at 835 = crotch
  rgb = SHIRT;
  ell([0, 1110, 5], [150, 150, 112]);                             // belly
  ell([0, 1290, 10], [165, 190, 120]);                            // chest: top 1480
  cap([-200, 1452, -10], [200, 1452, -10], 42, 42);               // shoulder girdle: top 1494 (acromion 1494 at x ±231)
  rgb = SKIN;
  cap([0, 1430, -12], [0, 1585, -12], 56, 52);                    // neck
  ell([0, 1668, 8], [77, 112, 98]);                               // head: top 1780

  const inside = (p, skip) => prims.some((q, qi) => qi !== skip && contains(q, p));
  const pts = [], cols = [];
  const push = (p, pi) => {
    if (inside(p, pi)) return;
    pts.push(p);
    const q = prims[pi];
    // hair on the top and back of the head, darker skin under the chin
    cols.push(q.rgb === SKIN && p[1] > 1690 * k && p[2] < 60 * k ? HAIR : q.rgb);
  };
  prims.forEach((q, pi) => {
    if (q.kind === 'ell') {
      const area = 4 * Math.PI * ((q.r[0] * q.r[1]) ** 1.6 / 3 + (q.r[0] * q.r[2]) ** 1.6 / 3 + (q.r[1] * q.r[2]) ** 1.6 / 3) ** (1 / 1.6);
      const n = Math.round((area / 36) * density);
      for (let i = 0; i < n; i++) {
        const z = 2 * rnd() - 1, t = 2 * Math.PI * rnd(), r = Math.sqrt(1 - z * z);
        push([q.c[0] + q.r[0] * r * Math.cos(t), q.c[1] + q.r[1] * z, q.c[2] + q.r[2] * r * Math.sin(t)], pi);
      }
    } else {
      const ax = q.b.map((v, i) => v - q.a[i]), L = Math.hypot(...ax), d = ax.map((v) => v / L);
      const ref = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
      const e1 = norm(cross(d, ref)), e2 = cross(d, e1);
      const n = Math.round((2 * Math.PI * ((q.ra + q.rb) / 2) * L) / 36 * density);
      for (let i = 0; i < n; i++) {
        const f = rnd(), t = 2 * Math.PI * rnd(), r = q.ra + (q.rb - q.ra) * f;
        push([0, 1, 2].map((j) => q.a[j] + d[j] * f * L + r * (Math.cos(t) * e1[j] + Math.sin(t) * e2[j])), pi);
      }
    }
  });
  if (opts.floor ?? true) {
    for (let x = -900; x <= 900; x += 18) for (let z = -900; z <= 900; z += 18) { pts.push([x + 6 * rnd(), -1 + 2 * rnd(), z + 6 * rnd()]); cols.push([180, 176, 168]); }
  }
  if (opts.clutter ?? true) {   // a stool 0.8 m to the side, standing on the floor
    for (let i = 0; i < 2500; i++) {
      const y = 450 * rnd(), t = 2 * Math.PI * rnd();
      pts.push([800 + 150 * Math.cos(t), y + 5, 300 + 150 * Math.sin(t)]); cols.push([140, 100, 60]);
    }
  }
  // turn about the vertical, move, metres, Y up (or Z up: x, -z, y)
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const out = new Float32Array(pts.length * 3);
  pts.forEach(([x, y, z], i) => {
    const X = (c * x + s * z + 312) / 1000, Z = (-s * x + c * z - 140) / 1000, Y = (y + 3) / 1000;
    if (opts.upZ) { out[i * 3] = X; out[i * 3 + 1] = -Z; out[i * 3 + 2] = Y; } else { out[i * 3] = X; out[i * 3 + 1] = Y; out[i * 3 + 2] = Z; }
  });
  const shoulderTip = 1494 * k, acromionX = 231 * k;
  const wristD = 591 * k;
  const wrist = [196 * k + Math.sin(40 * Math.PI / 180) * wristD, 1428 * k - Math.cos(40 * Math.PI / 180) * wristD];
  return {
    positions: out, triangles: null, colors: Uint8Array.from(cols.flat()),
    truth: {
      height: H, crotch: 835 * k, notch: 1462 * k, shoulder_width: 2 * acromionX,
      acromion: [acromionX, shoulderTip], wrist, knee: 507 * k, ankle: 70 * k, foot_length: 276 * k,
      arm: Math.hypot(wrist[0] - acromionX, wrist[1] - shoulderTip) + 0.4 * 0.108 * H,
    },
  };
}

function contains(q, p) {
  if (q.kind === 'ell') return ((p[0] - q.c[0]) / q.r[0]) ** 2 + ((p[1] - q.c[1]) / q.r[1]) ** 2 + ((p[2] - q.c[2]) / q.r[2]) ** 2 < 0.97;
  const ax = q.b.map((v, i) => v - q.a[i]), L2 = ax[0] ** 2 + ax[1] ** 2 + ax[2] ** 2;
  const f = ((p[0] - q.a[0]) * ax[0] + (p[1] - q.a[1]) * ax[1] + (p[2] - q.a[2]) * ax[2]) / L2;
  if (f < 0 || f > 1) return false;
  const c = q.a.map((v, i) => v + ax[i] * f);
  return Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]) < 0.97 * (q.ra + (q.rb - q.ra) * f);
}
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const l = Math.hypot(...a) || 1; return a.map((v) => v / l); };

export function writePly(positions, colors = null) {
  const n = positions.length / 3;
  const head = `ply\nformat binary_little_endian 1.0\ncomment synthetic\nelement vertex ${n}\nproperty float x\nproperty float y\nproperty float z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nend_header\n`;
  const hb = new TextEncoder().encode(head);
  const buf = new ArrayBuffer(hb.length + n * 15);
  new Uint8Array(buf).set(hb);
  const dv = new DataView(buf);
  for (let i = 0; i < n; i++) {
    const o = hb.length + i * 15;
    dv.setFloat32(o, positions[i * 3], true); dv.setFloat32(o + 4, positions[i * 3 + 1], true); dv.setFloat32(o + 8, positions[i * 3 + 2], true);
    dv.setUint8(o + 12, colors ? colors[i * 3] : 200); dv.setUint8(o + 13, colors ? colors[i * 3 + 1] : 180); dv.setUint8(o + 14, colors ? colors[i * 3 + 2] : 160);
  }
  return buf;
}
export function writeObj(positions) {
  let s = '# synthetic\n';
  for (let i = 0; i < positions.length; i += 3) s += `v ${positions[i].toFixed(5)} ${positions[i + 1].toFixed(5)} ${positions[i + 2].toFixed(5)}\n`;
  return new TextEncoder().encode(s).buffer;
}
