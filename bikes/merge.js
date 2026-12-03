// Combining several body scans into one model (the Body model page, static/body.html + ui/body.js).
// Pure math, no DOM: runs in ui/merge-worker.js and in the JS tests.
//
// A scan here is points in mm (Float32Array xyz), turned so that +y is up (the phone apps keep gravity on one axis).
// Each scan gets a rigid transform T = { R: 3x3 row-major (9 numbers), t: [x, y, z] } into the "world": the anchor
// scan's space, with the floor at y = 0. Points go to the world as R·p + t.
//
//   upright(points)                -> which axis was up (y unless it's clearly z); turns the points in place
//   findFloor(points)              -> floor height (mm) or null when the scan has no floor
//   isolate(points, seed, opts)    -> Uint8Array mask: the body you clicked on, without floor, walls, car
//   solvePairs(src, dst, upright)  -> T that moves src points onto dst points (least squares; yaw only if upright)
//   icp(src, dst, opts)            -> { T, rms, inliers }: refine T by matching each point to its nearest neighbour
//   roughAlign(src, dst, opts)     -> { T, rms, inliers }: no starting guess needed (floor to floor, try 12 turns)
//   distances(points, T, tree)     -> Float32Array: how far each point is from the anchor (mm), for the fit colours
//   partCapsules(J, part)          -> where a body part (a hand, a foot, the head...) is on the anchor, as capsules
//   placePart(src, tree, opts)     -> { T, rms, inliers }: line up a scan of one body part on that part of the anchor
//   mergeClouds(items, opts)       -> one cloud: where a more detailed scan covers a spot, its points replace the others'

export const IDENTITY = () => ({ R: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0] });

export function apply(T, p, out = new Float32Array(p.length)) {
  const R = T.R, t = T.t;
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i], y = p[i + 1], z = p[i + 2];
    out[i] = R[0] * x + R[1] * y + R[2] * z + t[0];
    out[i + 1] = R[3] * x + R[4] * y + R[5] * z + t[1];
    out[i + 2] = R[6] * x + R[7] * y + R[8] * z + t[2];
  }
  return out;
}

/** a then b: the transform that applies a first, then b. */
export function compose(b, a) {
  const R = new Array(9), t = [0, 0, 0];
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) R[r * 3 + c] = b.R[r * 3] * a.R[c] + b.R[r * 3 + 1] * a.R[3 + c] + b.R[r * 3 + 2] * a.R[6 + c];
    t[r] = b.R[r * 3] * a.t[0] + b.R[r * 3 + 1] * a.t[1] + b.R[r * 3 + 2] * a.t[2] + b.t[r];
  }
  return { R, t };
}

export const yawT = (deg, about = [0, 0, 0]) => {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const R = [c, 0, s, 0, 1, 0, -s, 0, c];
  // rotate about a vertical line through `about`
  return { R, t: [about[0] - (c * about[0] + s * about[2]), 0, about[2] - (-s * about[0] + c * about[2])] };
};
export const moveT = (x, y, z) => ({ R: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [x, y, z] });

/** Units to mm from the size (a person or a room), so metres, cm and mm files all work. */
export function toMM(p) {
  let big = 0;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[i + k]); hi[k] = Math.max(hi[k], p[i + k]); }
  for (let k = 0; k < 3; k++) big = Math.max(big, hi[k] - lo[k]);
  const scale = big < 30 ? 1000 : big < 1000 ? 10 : 1;   // a person in mm is over 1000; a room in cm under 10 m
  return { scale, units: { 1000: 'metres', 10: 'centimetres', 1: 'millimetres' }[scale] };
}

/**
 * Point spacing (mm) to keep when loading: 6 mm for a person or a room, 2 mm for a scan of one body part (a hand, a
 * foot, a head: under 1.2 m), so the detail you scanned it for isn't thinned away. p in mm.
 */
export function loadCell(p) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[i + k]); hi[k] = Math.max(hi[k], p[i + k]); }
  return Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) < 1200 ? 2 : 6;
}

/**
 * Turn the points so that up is +y. The iPhone apps export y up; a few export z up. Picks z only when the scan is
 * person-sized and z, not y, is its long axis. Proper rotation (no mirroring). Returns the axis used.
 */
export function upright(p) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[i + k]); hi[k] = Math.max(hi[k], p[i + k]); }
  const size = hi.map((h, k) => h - lo[k]);
  const zUp = size[2] > 1200 && size[2] < 2400 && size[1] < 1100;
  if (!zUp) return 'y';
  for (let i = 0; i < p.length; i += 3) {   // (x, y, z) -> (x, z, -y): z becomes up, a proper rotation
    const y = p[i + 1];
    p[i + 1] = p[i + 2];
    p[i + 2] = -y;
  }
  return 'z';
}

/** Flip a scan that came out upside down (half a turn about x). */
export const flipT = () => ({ R: [1, 0, 0, 0, -1, 0, 0, 0, -1], t: [0, 0, 0] });

/**
 * The floor: the most crowded 10 mm layer in the lower part of the scan, if it's much wider than a body
 * (over 1.2 m², bounding box). Returns the height of its top, or null (a scan of just you has no floor).
 * A scan of one body part (under 1.2 m across) is judged against a smaller patch, 0.12 m², several times wider than
 * a foot: a foot standing on the floor, or a hand on a table.
 */
export function findFloor(p) {
  let y0 = Infinity, y1 = -Infinity;
  const xz = [Infinity, -Infinity, Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3) {
    y0 = Math.min(y0, p[i + 1]); y1 = Math.max(y1, p[i + 1]);
    xz[0] = Math.min(xz[0], p[i]); xz[1] = Math.max(xz[1], p[i]); xz[2] = Math.min(xz[2], p[i + 2]); xz[3] = Math.max(xz[3], p[i + 2]);
  }
  const small = Math.max(y1 - y0, xz[1] - xz[0], xz[3] - xz[2]) < 1200;
  const minArea = small ? 1.2e5 : 1.2e6;
  const bins = new Map();
  for (let i = 1; i < p.length; i += 3) {
    const k = Math.floor((p[i] - y0) / 10);
    bins.set(k, (bins.get(k) || 0) + 1);
  }
  const ranked = [...bins.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  for (const [k, n] of ranked) {
    const y = y0 + k * 10;
    if (y > y0 + 0.6 * (y1 - y0) || n < 0.01 * (p.length / 3)) continue;   // the floor isn't high up, and it's crowded
    const lo = [Infinity, Infinity], hi = [-Infinity, -Infinity], ys = [];
    for (let i = 0; i < p.length; i += 3) {
      if (p[i + 1] >= y - 10 && p[i + 1] < y + 20) {
        lo[0] = Math.min(lo[0], p[i]); hi[0] = Math.max(hi[0], p[i]);
        lo[1] = Math.min(lo[1], p[i + 2]); hi[1] = Math.max(hi[1], p[i + 2]);
        ys.push(p[i + 1]);
      }
    }
    if ((hi[0] - lo[0]) * (hi[1] - lo[1]) < minArea) continue;
    if (small && n < 0.05 * (p.length / 3)) continue;   // a part scan's floor or table is a big share of its points
    ys.sort((a, b) => a - b);
    return ys[Math.floor(ys.length * 0.9)];
  }
  return null;
}

/**
 * The body you clicked on: voxels (cell mm) that touch, grown from the seed point, leaving out everything at or
 * below floor + cut (that layer joins everything in the room). Soles are given back afterwards: points in that layer
 * straight under the grown feet. Points farther than `radius` from the seed (sideways) are never taken, so a body
 * leaning on a car doesn't take the car.
 */
export function isolate(p, seed, { floorY = null, cell = 20, cut = 25, radius = 1600 } = {}) {
  const n = p.length / 3;
  const cutY = floorY == null ? -Infinity : floorY + cut;
  const K = (x, y, z) => (x + 4096) * 67108864 + (y + 4096) * 8192 + (z + 4096);   // exact for |cell index| < 4096
  const vox = new Map();   // key -> list of point indices
  const r2 = radius * radius;
  for (let i = 0; i < n; i++) {
    const x = p[i * 3], y = p[i * 3 + 1], z = p[i * 3 + 2];
    if (y <= cutY || (x - seed[0]) ** 2 + (z - seed[2]) ** 2 > r2) continue;
    const k = K(Math.floor(x / cell), Math.floor(y / cell), Math.floor(z / cell));
    const v = vox.get(k);
    if (v) v.push(i); else vox.set(k, [i]);
  }
  // start from the occupied voxel nearest the seed
  let start = null, best = Infinity;
  const sx = Math.floor(seed[0] / cell), sy = Math.floor(seed[1] / cell), sz = Math.floor(seed[2] / cell);
  for (let d = 0; d <= 8 && start == null; d++) {   // up to 16 cm: a click just off the skin still counts
    for (let a = -d; a <= d; a++) for (let b = -d; b <= d; b++) for (let c = -d; c <= d; c++) {
      const k = K(sx + a, sy + b, sz + c);
      if (vox.has(k) && a * a + b * b + c * c < best) { best = a * a + b * b + c * c; start = k; }
    }
  }
  const mask = new Uint8Array(n);
  if (start == null) return mask;
  const seen = new Set([start]);
  const queue = [start];
  const S1 = 67108864, S2 = 8192;
  while (queue.length) {
    const k = queue.pop();
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) {
      const j = k + a * S1 + b * S2 + c;
      if (!seen.has(j) && vox.has(j)) { seen.add(j); queue.push(j); }
    }
  }
  let low = Infinity;
  for (const k of seen) for (const i of vox.get(k)) { mask[i] = 1; low = Math.min(low, p[i * 3 + 1]); }
  if (floorY != null && low < cutY + 150) {
    // soles: columns under the grown body's lowest 120 mm
    const cols = new Set();
    for (const k of seen) for (const i of vox.get(k)) {
      if (p[i * 3 + 1] < cutY + 120) cols.add(Math.floor(p[i * 3] / cell) * 100003 + Math.floor(p[i * 3 + 2] / cell));
    }
    for (let i = 0; i < n; i++) {
      const y = p[i * 3 + 1];
      if (y > floorY && y <= cutY && cols.has(Math.floor(p[i * 3] / cell) * 100003 + Math.floor(p[i * 3 + 2] / cell))) mask[i] = 1;
    }
  }
  return mask;
}

/** Points where mask is set (or all), one per `cell` mm voxel. Returns indices into the original. */
export function sampleIdx(p, mask, cell) {
  const seen = new Set(), out = [];
  for (let i = 0; i < p.length / 3; i++) {
    if (mask && !mask[i]) continue;
    const k = Math.floor(p[i * 3] / cell) * 4.4e9 + Math.floor(p[i * 3 + 1] / cell) * 66000 + Math.floor(p[i * 3 + 2] / cell);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(i);
  }
  return out;
}
export function pick(p, idx) {
  const out = new Float32Array(idx.length * 3);
  idx.forEach((i, k) => { out[k * 3] = p[i * 3]; out[k * 3 + 1] = p[i * 3 + 1]; out[k * 3 + 2] = p[i * 3 + 2]; });
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Nearest neighbours: a k-d tree over a fixed set of points
// ---------------------------------------------------------------------------------------------------------------

export class KdTree {
  constructor(p) {
    this.p = p;
    const n = p.length / 3;
    this.idx = Uint32Array.from({ length: n }, (_, i) => i);
    this.build(0, n, 0);
  }
  build(lo, hi, axis) {   // median split, in place (iterative quickselect per level)
    if (hi - lo < 2) return;
    const mid = (lo + hi) >> 1, p = this.p, idx = this.idx;
    let l = lo, r = hi - 1;
    while (l < r) {
      const pv = p[idx[(l + r) >> 1] * 3 + axis];
      let i = l, j = r;
      while (i <= j) {
        while (p[idx[i] * 3 + axis] < pv) i++;
        while (p[idx[j] * 3 + axis] > pv) j--;
        if (i <= j) { const t = idx[i]; idx[i] = idx[j]; idx[j] = t; i++; j--; }
      }
      if (j < mid) l = i;
      if (mid < i) r = j;
    }
    this.build(lo, mid, (axis + 1) % 3);
    this.build(mid + 1, hi, (axis + 1) % 3);
  }
  /** nearest point to (x, y, z) within maxD: [index, distance²] or [-1, Infinity] */
  nearest(x, y, z, maxD = Infinity) {
    let best = -1, bd = maxD * maxD;
    const p = this.p, idx = this.idx;
    const q = [x, y, z];
    const walk = (lo, hi, axis) => {
      if (hi <= lo) return;
      const mid = (lo + hi) >> 1, i = idx[mid] * 3;
      const dx = p[i] - x, dy = p[i + 1] - y, dz = p[i + 2] - z;
      const d = dx * dx + dy * dy + dz * dz;
      if (d < bd) { bd = d; best = idx[mid]; }
      const diff = q[axis] - p[i + axis], next = (axis + 1) % 3;
      if (diff < 0) { walk(lo, mid, next); if (diff * diff < bd) walk(mid + 1, hi, next); } else { walk(mid + 1, hi, next); if (diff * diff < bd) walk(lo, mid, next); }
    };
    walk(0, idx.length, 0);
    return [best, bd];
  }
  /** indices of the k nearest points to (x, y, z), nearest first */
  knn(x, y, z, k) {
    const d = new Float64Array(k).fill(Infinity), id = new Int32Array(k).fill(-1);
    const p = this.p, idx = this.idx, q = [x, y, z];
    const walk = (lo, hi, axis) => {
      if (hi <= lo) return;
      const mid = (lo + hi) >> 1, i = idx[mid] * 3;
      const dx = p[i] - x, dy = p[i + 1] - y, dz = p[i + 2] - z;
      const dd = dx * dx + dy * dy + dz * dz;
      if (dd < d[k - 1]) {
        let j = k - 1;
        while (j > 0 && d[j - 1] > dd) { d[j] = d[j - 1]; id[j] = id[j - 1]; j--; }
        d[j] = dd; id[j] = idx[mid];
      }
      const diff = q[axis] - p[i + axis], next = (axis + 1) % 3;
      if (diff < 0) { walk(lo, mid, next); if (diff * diff < d[k - 1]) walk(mid + 1, hi, next); } else { walk(mid + 1, hi, next); if (diff * diff < d[k - 1]) walk(lo, mid, next); }
    };
    walk(0, idx.length, 0);
    return Array.from(id).filter((v) => v >= 0);
  }
  /** mean distance from (x, y, z) to its k nearest points, skipping the first `skip` (the point itself) */
  knnMean(x, y, z, k, skip = 0) {
    const m = k + skip;
    const d = new Float64Array(m).fill(Infinity);   // the m smallest squared distances, ascending
    const p = this.p, idx = this.idx, q = [x, y, z];
    const walk = (lo, hi, axis) => {
      if (hi <= lo) return;
      const mid = (lo + hi) >> 1, i = idx[mid] * 3;
      const dx = p[i] - x, dy = p[i + 1] - y, dz = p[i + 2] - z;
      const dd = dx * dx + dy * dy + dz * dz;
      if (dd < d[m - 1]) {
        let j = m - 1;
        while (j > 0 && d[j - 1] > dd) { d[j] = d[j - 1]; j--; }
        d[j] = dd;
      }
      const diff = q[axis] - p[i + axis], next = (axis + 1) % 3;
      if (diff < 0) { walk(lo, mid, next); if (diff * diff < d[m - 1]) walk(mid + 1, hi, next); } else { walk(mid + 1, hi, next); if (diff * diff < d[m - 1]) walk(lo, mid, next); }
    };
    walk(0, idx.length, 0);
    let s = 0, n = 0;
    for (let j = skip; j < m; j++) if (Number.isFinite(d[j])) { s += Math.sqrt(d[j]); n++; }
    return n ? s / n : Infinity;
  }
}

/**
 * Noise scores (statistical outlier removal): for each query point, the mean distance to its k nearest points in
 * the reference cloud (mm). Stray points sit far from everything, so their score is high; where several scans
 * overlap the surface is denser and real points score lower, so more scans make the cleaning surer.
 * selfIn: the query points are in the reference too (skip each one's own match).
 */
export function noiseScores(query, ref, { k = 12, selfIn = true, tree = null } = {}) {
  tree ??= new KdTree(ref);
  const out = new Float32Array(query.length / 3);
  for (let i = 0; i < out.length; i++) out[i] = tree.knnMean(query[i * 3], query[i * 3 + 1], query[i * 3 + 2], k, selfIn ? 1 : 0);
  return out;
}

/**
 * The cut-off for scores: mean + alpha standard deviations (over the finite scores), the classic statistical outlier
 * removal. (A sigma-clipped mean/spread was tried: on real phone scans, whose density varies a lot, it marked 6-12 %
 * of the points at 2.5, real edges included; this marks 1-3 %.)
 */
export function noiseLimit(scores, alpha) {
  let s = 0, s2 = 0, n = 0;
  for (const v of scores) if (Number.isFinite(v)) { s += v; s2 += v * v; n++; }
  if (!n) return Infinity;
  const mean = s / n, sd = Math.sqrt(Math.max(0, s2 / n - mean * mean));
  return mean + alpha * sd;
}

// ---------------------------------------------------------------------------------------------------------------
// Best rigid fit of point pairs
// ---------------------------------------------------------------------------------------------------------------

/**
 * The rotation + move that best puts src[i] onto dst[i] (flat xyz arrays of equal length), least squares.
 * upright: turn about the vertical only (both scans already have y up), which needs fewer, less exact pairs.
 * Full 3D uses Horn's quaternion method.
 */
export function solvePairs(src, dst, upright = true, w = null) {
  const n = src.length / 3;
  let W = 0;
  const ca = [0, 0, 0], cb = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const wi = w ? w[i] : 1;
    W += wi;
    for (let k = 0; k < 3; k++) { ca[k] += wi * src[i * 3 + k]; cb[k] += wi * dst[i * 3 + k]; }
  }
  for (let k = 0; k < 3; k++) { ca[k] /= W; cb[k] /= W; }
  const S = new Float64Array(9);   // S[r*3+c] = sum a_r b_c
  for (let i = 0; i < n; i++) {
    const wi = w ? w[i] : 1;
    const a = [src[i * 3] - ca[0], src[i * 3 + 1] - ca[1], src[i * 3 + 2] - ca[2]];
    const b = [dst[i * 3] - cb[0], dst[i * 3 + 1] - cb[1], dst[i * 3 + 2] - cb[2]];
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) S[r * 3 + c] += wi * a[r] * b[c];
  }
  let R;
  if (upright) {
    // R = yaw(θ): x' = c x + s z, z' = -s x + c z.  maximise sum b·Ra = c (Sxx + Szz) + s (Szx - Sxz)
    const th = Math.atan2(S[6] - S[2], S[0] + S[8]);
    const c = Math.cos(th), s = Math.sin(th);
    R = [c, 0, s, 0, 1, 0, -s, 0, c];
  } else {
    const [Sxx, Sxy, Sxz, Syx, Syy, Syz, Szx, Szy, Szz] = S;
    const N = [
      [Sxx + Syy + Szz, Syz - Szy, Szx - Sxz, Sxy - Syx],
      [Syz - Szy, Sxx - Syy - Szz, Sxy + Syx, Szx + Sxz],
      [Szx - Sxz, Sxy + Syx, -Sxx + Syy - Szz, Syz + Szy],
      [Sxy - Syx, Szx + Sxz, Syz + Szy, -Sxx - Syy + Szz],
    ];
    const [w0, x, y, z] = topEigenvector(N);
    R = [
      w0 * w0 + x * x - y * y - z * z, 2 * (x * y - w0 * z), 2 * (x * z + w0 * y),
      2 * (x * y + w0 * z), w0 * w0 - x * x + y * y - z * z, 2 * (y * z - w0 * x),
      2 * (x * z - w0 * y), 2 * (y * z + w0 * x), w0 * w0 - x * x - y * y + z * z,
    ];
  }
  const t = [0, 1, 2].map((r) => cb[r] - (R[r * 3] * ca[0] + R[r * 3 + 1] * ca[1] + R[r * 3 + 2] * ca[2]));
  return { R, t };
}

// Eigenvector of the largest eigenvalue of a symmetric 4x4 matrix (Jacobi rotations).
function topEigenvector(M) {
  const a = M.map((r) => r.slice());
  const v = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]];
  for (let sweep = 0; sweep < 50; sweep++) {
    let off = 0;
    for (let p = 0; p < 4; p++) for (let q = p + 1; q < 4; q++) off += a[p][q] * a[p][q];
    if (off < 1e-18) break;
    for (let p = 0; p < 4; p++) {
      for (let q = p + 1; q < 4; q++) {
        if (Math.abs(a[p][q]) < 1e-300) continue;
        const th = (a[q][q] - a[p][p]) / (2 * a[p][q]);
        const t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1));
        const c = 1 / Math.sqrt(t * t + 1), s = t * c;
        for (let k = 0; k < 4; k++) {
          const akp = a[k][p], akq = a[k][q];
          a[k][p] = c * akp - s * akq; a[k][q] = s * akp + c * akq;
        }
        for (let k = 0; k < 4; k++) {
          const apk = a[p][k], aqk = a[q][k];
          a[p][k] = c * apk - s * aqk; a[q][k] = s * apk + c * aqk;
        }
        for (let k = 0; k < 4; k++) {
          const vkp = v[k][p], vkq = v[k][q];
          v[k][p] = c * vkp - s * vkq; v[k][q] = s * vkp + c * vkq;
        }
      }
    }
  }
  let best = 0;
  for (let k = 1; k < 4; k++) if (a[k][k] > a[best][best]) best = k;
  const q = [v[0][best], v[1][best], v[2][best], v[3][best]];
  const len = Math.hypot(...q);
  return q.map((x) => x / len);
}

// ---------------------------------------------------------------------------------------------------------------
// ICP: match each point to the nearest anchor point, solve, repeat
// ---------------------------------------------------------------------------------------------------------------

/**
 * src: the scan's points (its own coordinates, a sample of ~10k), tree: KdTree over the anchor's world points.
 * Pairs farther than maxD are ignored, then only the closest `keep` share count: the parts that don't match
 * (an arm held differently, a bit of floor) drop out on their own. maxD shrinks as the fit improves.
 */
export function icp(src, tree, { T = IDENTITY(), iters = 40, upright = true, keep = 0.7, maxD = 150, minD = 12 } = {}) {
  const n = src.length / 3;
  const moved = new Float32Array(src.length);
  const A = new Float32Array(src.length), B = new Float32Array(src.length);
  const d2 = new Float64Array(n), pair = new Int32Array(n);
  let rms = Infinity, inliers = 0, last = Infinity;
  for (let it = 0; it < iters; it++) {
    apply(T, src, moved);
    let m = 0;
    for (let i = 0; i < n; i++) {
      const [j, d] = tree.nearest(moved[i * 3], moved[i * 3 + 1], moved[i * 3 + 2], maxD);
      pair[i] = j; d2[i] = d;
      if (j >= 0) m++;
    }
    if (m < 30) break;
    const ds = Array.from(d2).filter(Number.isFinite).sort((a, b) => a - b);
    const cut = ds[Math.max(0, Math.floor(ds.length * keep) - 1)];
    let k = 0, sum = 0;
    for (let i = 0; i < n; i++) {
      if (pair[i] < 0 || d2[i] > cut) continue;
      A[k * 3] = src[i * 3]; A[k * 3 + 1] = src[i * 3 + 1]; A[k * 3 + 2] = src[i * 3 + 2];
      const j = pair[i] * 3;
      B[k * 3] = tree.p[j]; B[k * 3 + 1] = tree.p[j + 1]; B[k * 3 + 2] = tree.p[j + 2];
      sum += d2[i];
      k++;
    }
    rms = Math.sqrt(sum / k);
    inliers = k / n;
    T = solvePairs(A.subarray(0, k * 3), B.subarray(0, k * 3), upright);
    maxD = Math.max(minD, Math.min(maxD, 3 * rms + minD));
    if (Math.abs(last - rms) < 0.05 && it > 4) break;
    last = rms;
  }
  return { T, rms, inliers };
}

/** Unit normal of the surface at each of the tree's points: the flattest direction of its k nearest neighbours. */
export function surfaceNormals(tree, k = 12) {
  const p = tree.p, N = new Float32Array(p.length);
  for (let i = 0; i < p.length; i += 3) {
    const ids = tree.knn(p[i], p[i + 1], p[i + 2], k);
    const c = [0, 0, 0];
    for (const j of ids) { c[0] += p[j * 3]; c[1] += p[j * 3 + 1]; c[2] += p[j * 3 + 2]; }
    for (let a = 0; a < 3; a++) c[a] /= ids.length || 1;
    const C = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (const j of ids) {
      const d = [p[j * 3] - c[0], p[j * 3 + 1] - c[1], p[j * 3 + 2] - c[2]];
      for (let r = 0; r < 3; r++) for (let s = 0; s < 3; s++) C[r * 3 + s] += d[r] * d[s];
    }
    N.set(smallestEigvec3(C), i);
  }
  return N;
}
// eigenvector of the smallest eigenvalue of a symmetric 3x3 (row-major), by Jacobi rotations
function smallestEigvec3(C) {
  const a = [[C[0], C[1], C[2]], [C[3], C[4], C[5]], [C[6], C[7], C[8]]];
  const v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 30; sweep++) {
    const off = a[0][1] ** 2 + a[0][2] ** 2 + a[1][2] ** 2;
    if (off < 1e-12 * (a[0][0] ** 2 + a[1][1] ** 2 + a[2][2] ** 2 + 1e-30)) break;
    for (let p = 0; p < 2; p++) for (let q = p + 1; q < 3; q++) {
      if (Math.abs(a[p][q]) < 1e-300) continue;
      const th = (a[q][q] - a[p][p]) / (2 * a[p][q]);
      const t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1));
      const c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < 3; k++) { const akp = a[k][p], akq = a[k][q]; a[k][p] = c * akp - s * akq; a[k][q] = s * akp + c * akq; }
      for (let k = 0; k < 3; k++) { const apk = a[p][k], aqk = a[q][k]; a[p][k] = c * apk - s * aqk; a[q][k] = s * apk + c * aqk; }
      for (let k = 0; k < 3; k++) { const vkp = v[k][p], vkq = v[k][q]; v[k][p] = c * vkp - s * vkq; v[k][q] = s * vkp + c * vkq; }
    }
  }
  let m = 0;
  for (let k = 1; k < 3; k++) if (a[k][k] < a[m][m]) m = k;
  return v3.norm([v[0][m], v[1][m], v[2][m]]);
}
// solve A x = b (n x n, Gaussian elimination with partial pivoting); A, b are changed
function solveLinear(A, b) {
  const n = b.length;
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
    [A[c], A[piv]] = [A[piv], A[c]]; [b[c], b[piv]] = [b[piv], b[c]];
    if (Math.abs(A[c][c]) < 1e-12) return null;
    for (let r = c + 1; r < n; r++) {
      const f = A[r][c] / A[c][c];
      for (let k = c; k < n; k++) A[r][k] -= f * A[c][k];
      b[r] -= f * b[c];
    }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = b[r];
    for (let k = r + 1; k < n; k++) s -= A[r][k] * x[k];
    x[r] = s / A[r][r];
  }
  return x;
}

/**
 * Point-to-plane ICP: each point is pulled onto the plane of the surface at its nearest anchor point, not onto that
 * point, so a scan slides freely along a smooth surface into place (point-to-point ICP crawls along a forearm or a
 * shin and stops before it gets there). Same trimming as icp. upright: turn about the vertical only.
 * normals: surfaceNormals(tree).
 */
export function icpPlane(src, tree, normals, { T = IDENTITY(), iters = 30, upright = false, keep = 0.9, maxD = 40, minD = 6 } = {}) {
  const n = src.length / 3;
  const moved = new Float32Array(src.length), d2 = new Float64Array(n), pair = new Int32Array(n);
  let rms = Infinity, inliers = 0;
  for (let it = 0; it < iters; it++) {
    apply(T, src, moved);
    for (let i = 0; i < n; i++) {
      const [j, d] = tree.nearest(moved[i * 3], moved[i * 3 + 1], moved[i * 3 + 2], maxD);
      pair[i] = j; d2[i] = d;
    }
    const ds = Array.from(d2).filter(Number.isFinite).sort((a, b) => a - b);
    if (ds.length < 30) break;
    const cut = ds[Math.max(0, Math.floor(ds.length * keep) - 1)];
    const A = Array.from({ length: 6 }, () => new Array(6).fill(0)), b = new Array(6).fill(0);
    let k = 0, sum = 0;
    for (let i = 0; i < n; i++) {
      if (pair[i] < 0 || d2[i] > cut) continue;
      const m = [moved[i * 3], moved[i * 3 + 1], moved[i * 3 + 2]], j = pair[i] * 3;
      const q = [tree.p[j], tree.p[j + 1], tree.p[j + 2]], nn = [normals[j], normals[j + 1], normals[j + 2]];
      const e = (q[0] - m[0]) * nn[0] + (q[1] - m[1]) * nn[1] + (q[2] - m[2]) * nn[2];
      const J = [...v3.cross(m, nn), ...nn];
      for (let r = 0; r < 6; r++) { b[r] += J[r] * e; for (let c = 0; c < 6; c++) A[r][c] += J[r] * J[c]; }
      sum += d2[i]; k++;
    }
    rms = Math.sqrt(sum / k);
    inliers = k / n;
    // damping (as in Levenberg-Marquardt), the same in every direction: a direction the surface can't tell (along a
    // round limb) then moves little per step instead of wandering off
    const st = (A[3][3] + A[4][4] + A[5][5]) / 3 || 1, sr = (A[0][0] + A[1][1] + A[2][2]) / 3 || 1;
    for (let r = 0; r < 6; r++) A[r][r] += 0.1 * (r < 3 ? sr : st);
    if (upright) { A[0][0] += 1e12 * sr; A[2][2] += 1e12 * sr; }
    const x = solveLinear(A, b);
    if (!x) break;
    const w = [x[0], x[1], x[2]], ang = v3.len(w);
    const Rinc = ang > 1e-12 ? axisAngle(v3.mul(w, 1 / ang), ang) : [1, 0, 0, 0, 1, 0, 0, 0, 1];
    T = compose({ R: Rinc, t: [x[3], x[4], x[5]] }, T);
    maxD = Math.max(minD, Math.min(maxD, 3 * rms + minD));
    if (ang < 1e-5 && Math.hypot(x[3], x[4], x[5]) < 0.01) break;
  }
  return { T, rms, inliers };
}
function axisAngle(k, a) {
  const c = Math.cos(a), s = Math.sin(a), C = 1 - c;
  return [c + k[0] * k[0] * C, k[0] * k[1] * C - k[2] * s, k[0] * k[2] * C + k[1] * s,
    k[1] * k[0] * C + k[2] * s, c + k[1] * k[1] * C, k[1] * k[2] * C - k[0] * s,
    k[2] * k[0] * C - k[1] * s, k[2] * k[1] * C + k[0] * s, c + k[2] * k[2] * C];
}

/** How well T puts src on the anchor: the typical distance of the closest 60 % (no cut-off). */
export function score(src, tree, T, keep = 0.6) {
  const moved = apply(T, src);
  const d = [];
  for (let i = 0; i < moved.length; i += 3) d.push(tree.nearest(moved[i], moved[i + 1], moved[i + 2], 400)[1]);
  d.sort((a, b) => a - b);
  const k = Math.floor(d.length * keep);
  let s = 0;
  for (let i = 0; i < k; i++) s += Math.min(d[i], 160000);
  return Math.sqrt(s / k);
}

/**
 * Line a scan up with no starting guess: its lowest point to the anchor's floor (y = 0), centre over centre, then
 * a short ICP from 12 turns (every 30°) and the best one refined.
 * src: sample of the scan's kept points; dst: sample of the anchor's world points; tree over dst.
 */
export function roughAlign(src, tree, { upright = true, srcFloor = null } = {}) {
  const centre = (p) => {
    let x = 0, z = 0, y0 = Infinity;
    for (let i = 0; i < p.length; i += 3) { x += p[i]; z += p[i + 2]; y0 = Math.min(y0, p[i + 1]); }
    const n = p.length / 3;
    return [x / n, y0, z / n];
  };
  const cs = centre(src), cd = centre(tree.p);
  const floorS = srcFloor ?? lowY(src), floorD = lowY(tree.p);
  const base = moveT(cd[0] - cs[0], floorD - floorS, cd[2] - cs[2]);
  let best = null;
  for (let deg = 0; deg < 360; deg += 30) {
    const T0 = compose(yawT(deg, [cd[0], 0, cd[2]]), base);
    const r = icp(src, tree, { T: T0, iters: 10, upright: true, maxD: 250 });
    const s = score(src, tree, r.T);
    if (!best || s < best.s) best = { ...r, s };
  }
  const fine = icp(src, tree, { T: best.T, iters: 40, upright, maxD: 60 });
  return fine;
}
function lowY(p) {   // 0.5th percentile height, so one stray point doesn't count as the floor
  const ys = [];
  for (let i = 1; i < p.length; i += 3) ys.push(p[i]);
  ys.sort((a, b) => a - b);
  return ys[Math.floor(ys.length * 0.005)];
}

/** Each point's distance to the nearest anchor point after T (mm, capped at cap). */
export function distances(p, T, tree, cap = 80) {
  const moved = apply(T, p);
  const out = new Float32Array(p.length / 3);
  for (let i = 0; i < out.length; i++) {
    const [, d] = tree.nearest(moved[i * 3], moved[i * 3 + 1], moved[i * 3 + 2], cap);
    out[i] = Number.isFinite(d) ? Math.sqrt(d) : cap;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Limbs: turn arms and legs at their joints so a scan in another pose matches the anchor's
// ---------------------------------------------------------------------------------------------------------------
//
// Parts (codes): 0 body (torso, pelvis, neck, head), then per side an upper and a lower segment. A lower segment hangs
// from its upper one; an upper one from the body.
export const PARTS = [
  { code: 0, key: 'body', name: 'Body' },
  { code: 1, key: 'upperArmL', name: 'Left upper arm', parent: 0, from: 'shoulderL', to: 'elbowL', limb: 'armL' },
  { code: 2, key: 'forearmL', name: 'Left forearm and hand', parent: 1, from: 'elbowL', to: 'handL', limb: 'armL' },
  { code: 3, key: 'upperArmR', name: 'Right upper arm', parent: 0, from: 'shoulderR', to: 'elbowR', limb: 'armR' },
  { code: 4, key: 'forearmR', name: 'Right forearm and hand', parent: 3, from: 'elbowR', to: 'handR', limb: 'armR' },
  { code: 5, key: 'thighL', name: 'Left thigh', parent: 0, from: 'hipL', to: 'kneeL', limb: 'legL' },
  { code: 6, key: 'shankL', name: 'Left shin and foot', parent: 5, from: 'kneeL', to: 'ankleL', limb: 'legL' },
  { code: 7, key: 'thighR', name: 'Right thigh', parent: 0, from: 'hipR', to: 'kneeR', limb: 'legR' },
  { code: 8, key: 'shankR', name: 'Right shin and foot', parent: 7, from: 'kneeR', to: 'ankleR', limb: 'legR' },
];
export const LIMBS = {
  armL: { name: 'Left arm', upper: 1, lower: 2, root: 'shoulderL', mid: 'elbowL', end: 'wristL' },
  armR: { name: 'Right arm', upper: 3, lower: 4, root: 'shoulderR', mid: 'elbowR', end: 'wristR' },
  legL: { name: 'Left leg', upper: 5, lower: 6, root: 'hipL', mid: 'kneeL', end: 'ankleL' },
  legR: { name: 'Right leg', upper: 7, lower: 8, root: 'hipR', mid: 'kneeR', end: 'ankleR' },
};
// the joints a person can correct, in the order they're listed
export const JOINTS = [
  ['shoulderL', 'Left shoulder'], ['elbowL', 'Left elbow'], ['wristL', 'Left wrist'],
  ['shoulderR', 'Right shoulder'], ['elbowR', 'Right elbow'], ['wristR', 'Right wrist'],
  ['hipL', 'Left hip'], ['kneeL', 'Left knee'], ['ankleL', 'Left ankle'],
  ['hipR', 'Right hip'], ['kneeR', 'Right knee'], ['ankleR', 'Right ankle'],
];

const v3 = {
  sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  mul: (a, k) => [a[0] * k, a[1] * k, a[2] * k],
  dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  len: (a) => Math.hypot(a[0], a[1], a[2]),
  lerp: (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t],
};
v3.norm = (a) => v3.mul(a, 1 / (v3.len(a) || 1));
export { v3 };

/** an affine map { M (3x3 row-major, any), t } applied to one point, and its inverse */
export const affine = (F, p) => [0, 1, 2].map((r) => F.M[r * 3] * p[0] + F.M[r * 3 + 1] * p[1] + F.M[r * 3 + 2] * p[2] + F.t[r]);
export function invertAffine(F) {
  const [a, b, c, d, e, f, g, h, i] = F.M;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  const M = [A, -(b * i - c * h), b * f - c * e, B, a * i - c * g, -(a * f - c * d), C, -(a * h - b * g), a * e - b * d].map((v) => v / det);
  return { M, t: [0, 1, 2].map((r) => -(M[r * 3] * F.t[0] + M[r * 3 + 1] * F.t[1] + M[r * 3 + 2] * F.t[2])) };
}

/**
 * Joint centres from the landmarks (canonical frame: y up, z forward, x = the person's left; see scan.js).
 * Shoulder: below and inside the bony tip (the ball of the joint sits ~4 cm under it). Elbow: 56 % of the way from
 * shoulder to wrist (upper arm 0.186 H, forearm 0.146 H; Winter). Hip: 4.5 % of height above the crotch, ±5 % of
 * height out. Knee and ankle: the leg sections found by findLandmarks. Hand end: a hand length past the wrist.
 */
export function skeleton(lm) {
  const H = lm.top[1];
  const J = {};
  for (const [s, side] of [['L', 1], ['R', -1]]) {
    const acr = lm[`acromion${s}`];
    const sh = [acr[0] - side * 0.012 * H, acr[1] - 0.024 * H, acr[2] - 0.005 * H];
    const wr = lm[`wrist${s}`];
    J[`shoulder${s}`] = sh;
    J[`wrist${s}`] = wr;
    J[`elbow${s}`] = v3.lerp(sh, wr, 0.56);
    J[`hip${s}`] = [side * 0.05 * H, lm.crotch[1] + 0.045 * H, lm.crotch[2]];
    J[`knee${s}`] = lm[`knee${s}`];
    J[`ankle${s}`] = lm[`ankle${s}`];
  }
  return withEnds(J, H);
}
/** hand ends and toes from the other joints (not corrected by hand: they follow the wrist and ankle) */
export function withEnds(J, H) {
  for (const s of ['L', 'R']) {
    const dir = v3.norm(v3.sub(J[`wrist${s}`], J[`elbow${s}`]));
    J[`hand${s}`] = v3.add(J[`wrist${s}`], v3.mul(dir, 0.108 * H));
  }
  J.H = H;
  return J;
}

function segDist(p, a, b) {   // distance from p to the segment a-b, and how far along it (0..1, unclamped t)
  const ab = v3.sub(b, a), L2 = v3.dot(ab, ab) || 1;
  const t = v3.dot(v3.sub(p, a), ab) / L2;
  const c = v3.add(a, v3.mul(ab, Math.max(0, Math.min(1, t))));
  return [v3.len(v3.sub(p, c)), t, Math.sqrt(L2)];
}

/**
 * Which part each point belongs to, and how much it follows that part near its joint.
 * pts: canonical points (flat), J: canonical joints. A point goes to the part it is relatively closest to: distance
 * to a limb's bone over that limb's typical radius, or for the body, distance from the torso's centre line inside an
 * ellipse the size of a torso. The head and neck are always body; a foot goes with its shin.
 * Weight w: a limb point within `blend` of its joint (along the bone) moves only partly (0 at the joint, 1 past
 * blend), so the skin bends instead of tearing at the shoulder, elbow, hip and knee.
 */
export function segment(pts, J, { blend = 0.035 } = {}) {
  const H = J.H, n = pts.length / 3;
  const codes = new Uint8Array(n), w = new Float32Array(n).fill(1);
  const shY = (J.shoulderL[1] + J.shoulderR[1]) / 2, hipY = (J.hipL[1] + J.hipR[1]) / 2;
  const shX = (Math.abs(J.shoulderL[0]) + Math.abs(J.shoulderR[0])) / 2;
  const torsoZ = ((J.hipL[2] + J.hipR[2]) / 2 + (J.shoulderL[2] + J.shoulderR[2]) / 2) / 2;
  const a = Math.max(0.085 * H, shX * 0.82), b = 0.07 * H;   // torso half-width and half-depth
  const crotchY = hipY - 0.045 * H;
  // toes: ankle forward and down to the floor
  const toe = (s) => [J[`ankle${s}`][0], 0.02 * H, J[`ankle${s}`][2] + 0.11 * H];
  const bones = [
    [1, J.shoulderL, J.elbowL, 0.032 * H], [2, J.elbowL, J.handL, 0.028 * H],
    [3, J.shoulderR, J.elbowR, 0.032 * H], [4, J.elbowR, J.handR, 0.028 * H],
    [5, J.hipL, J.kneeL, 0.05 * H], [6, J.kneeL, J.ankleL, 0.033 * H], [6, J.ankleL, toe('L'), 0.03 * H],
    [7, J.hipR, J.kneeR, 0.05 * H], [8, J.kneeR, J.ankleR, 0.033 * H], [8, J.ankleR, toe('R'), 0.03 * H],
  ];
  const B = blend * H;
  for (let i = 0; i < n; i++) {
    const p = [pts[i * 3], pts[i * 3 + 1], pts[i * 3 + 2]];
    // body: inside the torso ellipse between crotch and shoulders (up to the top of the shoulders), or the head/neck
    let best = 0, bd = Infinity;
    if (p[1] > crotchY && p[1] < shY + 0.04 * H) bd = Math.hypot(p[0] / a, (p[2] - torsoZ) / b);
    else if (p[1] >= shY + 0.04 * H && Math.abs(p[0]) < shX * 0.75) bd = 0;
    else if (p[1] <= crotchY && p[1] > crotchY - 0.03 * H && Math.abs(p[0]) < 0.03 * H) bd = 0.9;   // under the crotch
    if (bd > 0) {
      for (const [code, s, e, r] of bones) {
        const [d] = segDist(p, s, e);
        if (d / r < bd) { bd = d / r; best = code; }
      }
    }
    codes[i] = best;
    if (best) {
      const part = PARTS[best];
      const [, t, L] = segDist(p, J[part.from], J[part.to]);
      const s = t * L;   // mm past the joint along the bone
      const x = Math.max(0, Math.min(1, s / B));
      w[i] = x * x * (3 - 2 * x);
    }
  }
  return { codes, w };
}

/** Rotation about pivot P that best puts src on dst (pairs), any direction (Horn), no move of P. */
export function solvePivot(src, dst, P) {
  const a = Float32Array.from(src), b = Float32Array.from(dst);
  for (let i = 0; i < a.length; i += 3) for (let k = 0; k < 3; k++) { a[i + k] -= P[k]; b[i + k] -= P[k]; }
  // solvePairs centres the points; here the centre must be P, so add the mirror image of every pair about P
  // (the centroid becomes P and the cross-covariance doubles; the best rotation is unchanged)
  const n = a.length;
  const A = new Float32Array(n * 2), Bm = new Float32Array(n * 2);
  A.set(a); Bm.set(b);
  for (let i = 0; i < n; i++) { A[n + i] = -a[i]; Bm[n + i] = -b[i]; }
  const { R } = solvePairs(A, Bm, false);
  return { R, t: [0, 1, 2].map((r) => P[r] - (R[r * 3] * P[0] + R[r * 3 + 1] * P[1] + R[r * 3 + 2] * P[2])) };
}

/** The rotation about P that turns direction u onto direction v (shortest way). */
export function rotateOnto(P, u, v) {
  u = v3.norm(u); v = v3.norm(v);
  const c = v3.dot(u, v);
  let k = v3.cross(u, v);
  const s = v3.len(k);
  let R;
  if (s < 1e-9) R = c > 0 ? [1, 0, 0, 0, 1, 0, 0, 0, 1] : (() => {   // opposite: half a turn about any perpendicular
    const q = v3.norm(Math.abs(u[0]) < 0.9 ? v3.cross(u, [1, 0, 0]) : v3.cross(u, [0, 1, 0]));
    return [2 * q[0] * q[0] - 1, 2 * q[0] * q[1], 2 * q[0] * q[2], 2 * q[1] * q[0], 2 * q[1] * q[1] - 1, 2 * q[1] * q[2], 2 * q[2] * q[0], 2 * q[2] * q[1], 2 * q[2] * q[2] - 1];
  })();
  else {
    k = v3.mul(k, 1 / s);
    const C = 1 - c;
    R = [c + k[0] * k[0] * C, k[0] * k[1] * C - k[2] * s, k[0] * k[2] * C + k[1] * s,
      k[1] * k[0] * C + k[2] * s, c + k[1] * k[1] * C, k[1] * k[2] * C - k[0] * s,
      k[2] * k[0] * C - k[1] * s, k[2] * k[1] * C + k[0] * s, c + k[2] * k[2] * C];
  }
  return { R, t: [0, 1, 2].map((r) => P[r] - (R[r * 3] * P[0] + R[r * 3 + 1] * P[1] + R[r * 3 + 2] * P[2])) };
}
export const angleOf = (T) => (Math.acos(Math.max(-1, Math.min(1, (T.R[0] + T.R[4] + T.R[8] - 1) / 2))) * 180) / Math.PI;

/** ICP for one limb segment: turn only, about the pivot P (world). Same trimming as icp. */
export function pivotICP(src, tree, P, { T = IDENTITY(), iters = 40, keep = 0.75, maxD = 120, minD = 10 } = {}) {
  const n = src.length / 3;
  const moved = new Float32Array(src.length), A = new Float32Array(src.length), B = new Float32Array(src.length);
  const d2 = new Float64Array(n), pair = new Int32Array(n);
  let rms = Infinity, last = Infinity, inliers = 0;
  for (let it = 0; it < iters; it++) {
    apply(T, src, moved);
    for (let i = 0; i < n; i++) {
      const [j, d] = tree.nearest(moved[i * 3], moved[i * 3 + 1], moved[i * 3 + 2], maxD);
      pair[i] = j; d2[i] = d;
    }
    const ds = Array.from(d2).filter(Number.isFinite).sort((x, y) => x - y);
    if (ds.length < 20) break;
    const cut = ds[Math.max(0, Math.floor(ds.length * keep) - 1)];
    let k = 0, sum = 0;
    for (let i = 0; i < n; i++) {
      if (pair[i] < 0 || d2[i] > cut) continue;
      for (let c = 0; c < 3; c++) { A[k * 3 + c] = src[i * 3 + c]; B[k * 3 + c] = tree.p[pair[i] * 3 + c]; }
      sum += d2[i];
      k++;
    }
    rms = Math.sqrt(sum / k);
    inliers = k / n;
    T = solvePivot(A.subarray(0, k * 3), B.subarray(0, k * 3), P);
    maxD = Math.max(minD, Math.min(maxD, 3 * rms + minD));
    if (Math.abs(last - rms) < 0.05 && it > 4) break;
    last = rms;
  }
  return { T, rms, inliers };
}

const inv = (T) => {
  const R = T.R, Rt = [R[0], R[3], R[6], R[1], R[4], R[7], R[2], R[5], R[8]];
  return { R: Rt, t: [0, 1, 2].map((r) => -(Rt[r * 3] * T.t[0] + Rt[r * 3 + 1] * T.t[1] + Rt[r * 3 + 2] * T.t[2])) };
};
export { inv as invertRigid };
// a direction pointing down, leaning `deg` toward the horizontal direction v (v's height ignored)
const tilt = (v, deg) => { const a = (deg * Math.PI) / 180, h = v3.norm([v[0], 0, v[2]]); return [h[0] * Math.sin(a), -Math.cos(a), h[2] * Math.sin(a)]; };

/**
 * Line up each limb of a scan with the anchor's (articulated ICP). Both in world coordinates, the scan's body already
 * lined up. Only the anchor needs a skeleton and parts (it's the reference); the scan's points are sorted into body /
 * upper / lower segment by which they match best once the limb is turned, and the turn is refitted on that sorting,
 * a few times over. So a scan with the arms down (hard to find joints in: the arms touch the sides) can still be
 * matched to an anchor with the arms out.
 *   src: { p (world, flat), guess?: { [limb]: direction root→end in the scan } }
 *   dst: { p (world), codes (parts, see segment), J (world joints of the anchor) }
 * Per limb, starts from several directions (the guess, hanging down, 45° out, as the anchor holds it) and keeps the
 * one that explains the scan's points best. The whole limb turns about the root joint (shoulder / hip), then the lower
 * segment about the middle joint (elbow / knee), both the anchor's joints.
 * Returns { T: { [code]: transform scan pose -> anchor pose }, codes, w (per src point), report }.
 */
export function alignLimbs(src, dst, limbs = Object.keys(LIMBS), { blend = 0.035, outer = 8 } = {}) {
  const H = dst.J.H || 1750;
  const n = src.p.length / 3;
  const subset = (cloud, codes, test) => {
    const idx = [];
    for (let i = 0; i < codes.length; i++) if (test(codes[i])) idx.push(i);
    return pick(cloud, idx);
  };
  const T = {}, report = {};
  const codes = new Uint8Array(n), w = new Float32Array(n).fill(1);
  const best = new Float32Array(n).fill(Infinity);   // each scan point's best distance so far (body or a limb)
  // body: the anchor's points not on any limb being fitted
  const limbCodes = limbs.flatMap((k) => [LIMBS[k].upper, LIMBS[k].lower]);
  const bodyTree = new KdTree(subset(dst.p, dst.codes, (c) => !limbCodes.includes(c)));
  for (let i = 0; i < n; i++) best[i] = Math.sqrt(bodyTree.nearest(src.p[i * 3], src.p[i * 3 + 1], src.p[i * 3 + 2], 80)[1]);

  for (const key of limbs) {
    const L = LIMBS[key];
    const P = dst.J[L.root], M = dst.J[L.mid], E = dst.J[L.end];
    const dUp = subset(dst.p, dst.codes, (c) => c === L.upper), dLow = subset(dst.p, dst.codes, (c) => c === L.lower);
    if (dUp.length < 600 || dLow.length < 300) { report[key] = { skipped: 'the anchor shows too little of this limb' }; continue; }
    const treeUp = new KdTree(dUp), treeLow = new KdTree(dLow), treeAll = new KdTree(subset(dst.p, dst.codes, (c) => c === L.upper || c === L.lower));
    // the scan's points that could be this limb: within reach of the root joint, on its side of the body
    const reach = v3.len(v3.sub(M, P)) + v3.len(v3.sub(dst.J[key.startsWith('arm') ? `hand${key.slice(-1)}` : L.end], M)) + 0.06 * H;
    const other = dst.J[L.root.slice(0, -1) + (key.endsWith('L') ? 'R' : 'L')];   // the same joint on the other side
    const across = v3.norm(v3.sub(P, other)), mid = v3.lerp(P, other, 0.5);
    const cand = [];
    for (let i = 0; i < n; i++) {
      const p = [src.p[i * 3], src.p[i * 3 + 1], src.p[i * 3 + 2]];
      if (v3.dot(v3.sub(p, mid), across) > 0.02 * H && v3.len(v3.sub(p, P)) < reach) cand.push(i);
    }
    if (cand.length < 300) { report[key] = { skipped: 'too few points of this limb in the scan' }; continue; }
    const step = Math.max(1, Math.ceil(cand.length / 3500));
    const fitIdx = cand.filter((_, k) => k % step === 0);
    const C = pick(src.p, fitIdx);
    const m = fitIdx.length;
    const bodyD = Float32Array.from(fitIdx, (i) => best[i]);

    const dAnchor = v3.sub(E, P);
    const starts = [dAnchor, tilt(across, 8), tilt(across, 45)];
    if (src.guess?.[key]) starts.unshift(src.guess[key]);
    let pick1 = null;
    for (const u of starts) {
      let Tup = rotateOnto(P, u, dAnchor), Tlow = Tup;
      const lab = new Uint8Array(m);   // 0 body, 1 upper, 2 lower
      let cost = Infinity;
      for (let it = 0; it < outer; it++) {
        // E: which part explains each point best (body slightly preferred: a tie stays put)
        const A = apply(Tup, C), B = apply(Tlow, C);
        cost = 0;
        for (let k = 0; k < m; k++) {
          const du = Math.sqrt(treeUp.nearest(A[k * 3], A[k * 3 + 1], A[k * 3 + 2], 80)[1]);
          const dl = Math.sqrt(treeLow.nearest(B[k * 3], B[k * 3 + 1], B[k * 3 + 2], 80)[1]);
          const db = bodyD[k] - 2;
          lab[k] = db <= du && db <= dl ? 0 : du <= dl ? 1 : 2;
          cost += Math.min(40, db + 2, du, dl);
        }
        cost /= m;
        // M: whole limb about the root, then the lower segment about the middle joint
        const limb = [], low = [];
        for (let k = 0; k < m; k++) { if (lab[k]) limb.push(k); if (lab[k] === 2) low.push(k); }
        if (limb.length < 100) break;
        const r1 = pivotICP(pick(C, limb), treeAll, P, { T: Tup, iters: 6, maxD: it ? 60 : 150 });
        const rel0 = compose(Tlow, inv(Tup));
        Tup = r1.T;
        if (low.length > 60) {
          const r2 = pivotICP(apply(Tup, pick(C, low)), treeLow, M, { T: rel0, iters: 6, maxD: it ? 50 : 120 });
          Tlow = compose(angleOf(r2.T) < 100 ? r2.T : IDENTITY(), Tup);
        } else Tlow = Tup;
      }
      if (!pick1 || cost < pick1.cost) pick1 = { Tup, Tlow, cost, start: u };
    }
    T[L.upper] = pick1.Tup;
    T[L.lower] = pick1.Tlow;
    // label every candidate point with the final turns, and its blend weight near the joint (in the anchor's pose)
    const A = apply(pick1.Tup, pick(src.p, cand)), B = apply(pick1.Tlow, pick(src.p, cand));
    const bone = (pp, a, b) => { const ab = v3.sub(b, a); return v3.dot(v3.sub(pp, a), v3.norm(ab)); };
    const blendMM = blend * H;
    // the limb's bones in the scan's own pose: a point inside them is the limb even where its shape doesn't match the
    // anchor's (a fist against the thigh vs an open hand), unless it matches the body as it is
    const isArm = key.startsWith('arm');
    const tip = isArm ? dst.J[`hand${key.slice(-1)}`] : E;
    const rigidAt = (Tr, p) => affine({ M: Tr.R, t: Tr.t }, p);
    const Ms = rigidAt(inv(pick1.Tup), M), Ts = rigidAt(inv(pick1.Tlow), tip);
    const rUp = (isArm ? 0.034 : 0.05) * H, rLow = (isArm ? 0.03 : 0.035) * H;
    let fit = 0, nf = 0;
    cand.forEach((i, k) => {
      const qa = [A[k * 3], A[k * 3 + 1], A[k * 3 + 2]], qb = [B[k * 3], B[k * 3 + 1], B[k * 3 + 2]];
      const du = Math.sqrt(treeUp.nearest(qa[0], qa[1], qa[2], 80)[1]);
      const dl = Math.sqrt(treeLow.nearest(qb[0], qb[1], qb[2], 80)[1]);
      let d = Math.min(du, dl);
      let lower = dl < du;
      if (!(d < best[i] - 2)) {
        const p = [src.p[i * 3], src.p[i * 3 + 1], src.p[i * 3 + 2]];
        const [dU, tU] = segDist(p, P, Ms), [dL] = segDist(p, Ms, Ts);
        const inUp = dU < rUp && tU > 0.15, inLow = dL < rLow;
        if (!(inUp || inLow) || best[i] < 8) return;
        lower = inLow && (!inUp || dL < dU);
        d = Math.min(best[i], 6);   // claimed by shape: later limbs take it only with a near-perfect match
      }
      best[i] = d;
      codes[i] = lower ? L.lower : L.upper;
      const s = lower ? bone(qb, M, E) : bone(qa, P, M);
      const x = Math.max(0, Math.min(1, s / blendMM));
      w[i] = x * x * (3 - 2 * x);
      if (Number.isFinite(Math.min(du, dl))) { fit += Math.min(du, dl); nf++; }
    });
    report[key] = { turn: angleOf(pick1.Tup), bend: angleOf(compose(pick1.Tlow, inv(pick1.Tup))), gap: nf ? fit / nf : null,
      points: nf, cost: pick1.cost };
  }
  return { T, codes, w, report };
}

/** World positions of a scan's points with its limbs turned: lerp between the parent's and the part's transform. */
export function deform(world, codes, w, T) {
  const out = new Float32Array(world.length);
  const q = [0, 0, 0];
  const app = (Tc, i) => {
    if (!Tc) { q[0] = world[i]; q[1] = world[i + 1]; q[2] = world[i + 2]; return q; }
    const R = Tc.R, x = world[i], y = world[i + 1], z = world[i + 2];
    q[0] = R[0] * x + R[1] * y + R[2] * z + Tc.t[0];
    q[1] = R[3] * x + R[4] * y + R[5] * z + Tc.t[1];
    q[2] = R[6] * x + R[7] * y + R[8] * z + Tc.t[2];
    return q;
  };
  for (let k = 0; k < codes.length; k++) {
    const i = k * 3, c = codes[k];
    const Tc = c ? T[c] : null;
    if (!Tc) { out[i] = world[i]; out[i + 1] = world[i + 1]; out[i + 2] = world[i + 2]; continue; }
    const par = PARTS[c].parent;
    const [px, py, pz] = app(par ? T[par] : null, i);
    const [cx, cy, cz] = app(Tc, i);
    const f = w[k];
    out[i] = px + (cx - px) * f; out[i + 1] = py + (cy - py) * f; out[i + 2] = pz + (cz - pz) * f;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Scans of one body part (a hand, a foot, the head...): where they go on the anchor, and how they join it
// ---------------------------------------------------------------------------------------------------------------

/** What a scan can show. `rank`: how detailed it usually is (a hand scan beats an arm scan beats a whole body). */
export const SCAN_PARTS = [
  { key: 'body', name: 'Whole body', rank: 0 },
  { key: 'head', name: 'Head and neck', rank: 2 },
  { key: 'torso', name: 'Torso', rank: 1 },
  { key: 'armL', name: 'Left arm', rank: 1 }, { key: 'armR', name: 'Right arm', rank: 1 },
  { key: 'handL', name: 'Left hand', rank: 2 }, { key: 'handR', name: 'Right hand', rank: 2 },
  { key: 'legL', name: 'Left leg', rank: 1 }, { key: 'legR', name: 'Right leg', rank: 1 },
  { key: 'footL', name: 'Left foot', rank: 2 }, { key: 'footR', name: 'Right foot', rank: 2 },
];
export const partInfo = (key) => SCAN_PARTS.find((x) => x.key === key) || null;

/** A first guess of what a scan shows from its size (mm, y up): person-tall is a whole body, else unknown (null). */
export function guessPart(p) {
  let y0 = Infinity, y1 = -Infinity;
  for (let i = 1; i < p.length; i += 3) { y0 = Math.min(y0, p[i]); y1 = Math.max(y1, p[i]); }
  return y1 - y0 > 1200 ? 'body' : null;
}

/**
 * Extra points on the anchor for the part regions, from its canonical joints (y up, z forward, x = left): toes,
 * pelvis, neck and the top of the head. Same rule as segment() for the toes.
 */
export function partJoints(J) {
  const H = J.H;
  const sh = v3.lerp(J.shoulderL, J.shoulderR, 0.5);
  return {
    toeL: [J.ankleL[0], 0.02 * H, J.ankleL[2] + 0.11 * H],
    toeR: [J.ankleR[0], 0.02 * H, J.ankleR[2] + 0.11 * H],
    pelvis: v3.lerp(J.hipL, J.hipR, 0.5),
    neck: [sh[0], sh[1] + 0.035 * H, sh[2]],
    headTop: [sh[0], H, sh[2]],
  };
}

/**
 * Where a body part is on the anchor: capsules [a, b, radius] around its bones (world mm). J: the anchor's world
 * joints with the partJoints() extras, and H. The regions overlap a little at the joints (a hand scan usually shows
 * the wrist too); 'torso' and 'head' are used with the anchor's body points only (code 0), not its arms.
 */
export function partCapsules(J, part) {
  const H = J.H, s = part.slice(-1);
  switch (/[LR]$/.test(part) ? part.slice(0, -1) : part) {
    case 'foot': return [[J[`ankle${s}`], J[`toe${s}`], 0.06 * H], [v3.lerp(J[`knee${s}`], J[`ankle${s}`], 0.6), J[`ankle${s}`], 0.045 * H]];
    case 'leg': return [[J[`hip${s}`], J[`knee${s}`], 0.08 * H], [J[`knee${s}`], J[`ankle${s}`], 0.055 * H], [J[`ankle${s}`], J[`toe${s}`], 0.06 * H]];
    case 'hand': return [[J[`wrist${s}`], J[`hand${s}`], 0.05 * H], [v3.lerp(J[`elbow${s}`], J[`wrist${s}`], 0.6), J[`wrist${s}`], 0.035 * H]];
    case 'arm': return [[J[`shoulder${s}`], J[`elbow${s}`], 0.055 * H], [J[`elbow${s}`], J[`wrist${s}`], 0.045 * H], [J[`wrist${s}`], J[`hand${s}`], 0.05 * H]];
    case 'head': return [[J.neck, J.headTop, 0.075 * H]];
    case 'torso': return [[J.pelvis, J.neck, 0.16 * H]];
    default: return [];
  }
}
export function inCapsules(caps, x, y, z) {
  const p = [x, y, z];
  for (const [a, b, r] of caps) if (segDist(p, a, b)[0] < r) return true;
  return false;
}
/** The anchor's points of one body part. pts: world (flat); codes: the anchor's parts (segment), or null. */
export function partPoints(pts, codes, J, part) {
  const caps = partCapsules(J, part);
  const bodyOnly = part === 'torso' || part === 'head';
  const idx = [];
  for (let i = 0; i < pts.length / 3; i++) {
    if (bodyOnly && codes && codes[i] !== 0) continue;
    if (inCapsules(caps, pts[i * 3], pts[i * 3 + 1], pts[i * 3 + 2])) idx.push(i);
  }
  return pick(pts, idx);
}

/** The direction points spread out most along (top eigenvector of their covariance, by power iteration). */
export function mainAxis(p) {
  const c = centroid(p), C = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let i = 0; i < p.length; i += 3) {
    const d = [p[i] - c[0], p[i + 1] - c[1], p[i + 2] - c[2]];
    for (let r = 0; r < 3; r++) for (let k = 0; k < 3; k++) C[r * 3 + k] += d[r] * d[k];
  }
  let v = [0.577, 0.577, 0.577];
  for (let it = 0; it < 60; it++) v = v3.norm([0, 1, 2].map((r) => C[r * 3] * v[0] + C[r * 3 + 1] * v[1] + C[r * 3 + 2] * v[2]));
  return v;
}

// starting turns: the scan's up along each of the 6 axis directions (then turned about the vertical)
const AXES = [[1, 0, 0, 0, 1, 0, 0, 0, 1], [1, 0, 0, 0, 0, -1, 0, 1, 0], [1, 0, 0, 0, -1, 0, 0, 0, -1], [1, 0, 0, 0, 0, 1, 0, -1, 0],
  [0, -1, 0, 1, 0, 0, 0, 0, 1], [0, 1, 0, -1, 0, 0, 0, 0, 1]];
export function centroid(p) {
  const c = [0, 0, 0];
  for (let i = 0; i < p.length; i += 3) { c[0] += p[i]; c[1] += p[i + 1]; c[2] += p[i + 2]; }
  return c.map((v) => v / Math.max(1, p.length / 3));
}

/**
 * Line up a scan of one body part (a hand, a foot, the head...) on that part of the anchor, with no starting guess.
 * Unlike roughAlign it doesn't put the scan's lowest point on the floor (a hand scan's lowest point is a fingertip)
 * and needn't keep the scan level (a hand can be scanned held any way): the scan's centre goes to the centre of the
 * part, then from many turns (upright: 12 about the vertical; else 48: the scan's up along each axis, 8 turns each)
 * a short point-to-point ICP (steady from far) and a point-to-plane one (settles along round surfaces), on ~600 of the
 * points; the best 6 are slid along the part's axis and judged on all points by score(); last a full point-to-plane
 * fit that may tilt (the part may be held a bit differently than in the anchor).
 * src: the scan's points (own coordinates, a sample); tree: KdTree over the anchor's points of that part (world).
 */
export function placePart(src, tree, { upright = false, tilt = true } = {}) {
  const cd = centroid(tree.p);
  const normals = surfaceNormals(tree);
  const yaws = upright ? 12 : 8;
  const n = src.length / 3, step = Math.max(1, Math.floor(n / 600));
  const few = pick(src, Array.from({ length: Math.floor(n / step) }, (_, k) => k * step));
  const tried = [];
  const ax = mainAxis(tree.p);
  const tryFrom = (TA, yawSteps) => {
    // icp's upright solve is a yaw from the points it's given, so turn the points first and add the turn back after
    const sA = apply(TA, few), cs = centroid(sA);
    for (let k = 0; k < yawSteps; k++) {
      const T0 = compose(yawT((360 / yawSteps) * k, cd), moveT(cd[0] - cs[0], cd[1] - cs[1], cd[2] - cs[2]));
      // turn + move first (steady from far). Nearly all points count: a scan of the same part has little that doesn't
      // match, and the trimming that suits whole bodies (keep 70 %) drops just the toes or fingers that fix the turn
      const r = icp(sA, tree, { T: T0, iters: 15, upright: true, maxD: 150, minD: 25, keep: 0.95 });
      const T = icpPlane(few, tree, normals, { T: compose(r.T, TA), iters: 15, upright, maxD: 60, minD: 10, keep: 0.9 }).T;
      tried.push({ T, s: score(few, tree, T) });
    }
  };
  for (const A of upright ? [AXES[0]] : AXES) tryFrom({ R: A, t: [0, 0, 0] }, yaws);
  if (!upright) {
    // and the scan's long axis along the part's (either way round), turned every 30° about it: a hand with its forearm,
    // a foot, an arm or a leg is long, so this lands close whatever way it was held
    const axS = mainAxis(few);
    for (const sign of [1, -1]) {
      const R1 = rotateOnto([0, 0, 0], v3.mul(axS, sign), ax).R;
      for (let k = 0; k < 12; k++) tryFrom({ R: compose({ R: axisAngle(ax, (k * Math.PI) / 6), t: [0, 0, 0] }, { R: R1, t: [0, 0, 0] }).R, t: [0, 0, 0] }, 1);
    }
  }
  tried.sort((a, b) => a.s - b.s);
  // Slide along the part's long axis. A forearm, shin or neck is nearly a cylinder, and the scan's centre needn't be
  // the region's centre (a hand scan ends on the forearm wherever you stopped): try offsets along the axis (±100 mm,
  // every 20) from each of the best few, then every 5 around the best, judged on all the points.
  let best = null;
  const slide = (starts, from, to, step) => {
    for (const c of starts) {
      for (let d = from; d <= to; d += step) {
        const T0 = compose(moveT(ax[0] * d, ax[1] * d, ax[2] * d), c.T);
        const T = icpPlane(few, tree, normals, { T: T0, iters: 12, upright, maxD: 40, minD: 8, keep: 0.9 }).T;
        const s = score(src, tree, T);
        if (!best || s < best.s) best = { T, s };
      }
    }
  };
  slide(tried.slice(0, 4), -100, 100, 20);
  slide([best], -10, 10, 5);
  const plane = icpPlane(src, tree, normals, { T: best.T, iters: 40, upright: upright && !tilt, maxD: 40, minD: 6, keep: 0.9 });
  const fine = score(src, tree, plane.T) <= best.s + 0.05 ? plane : { ...plane, T: best.T };
  return { ...fine, score: score(src, tree, fine.T) };
}

/**
 * What a scan of one part takes over in the combination: its region (caps), an axis along the limb from the body
 * outward (a -> b), whether it ends on both sides (an arm scan may stop before the hand; a hand scan owns everything
 * out to the fingertips), and which of the anchor's parts (segment codes) it may replace. See mergeClouds.
 */
const OWN = {
  hand: { from: 'elbow', to: 'wrist', both: false, codes: { L: [2], R: [4] } },
  foot: { from: 'knee', to: 'ankle', both: false, codes: { L: [6], R: [8] } },
  arm: { from: 'shoulder', to: 'wrist', both: true, codes: { L: [1, 2], R: [3, 4] } },
  leg: { from: 'hip', to: 'ankle', both: true, codes: { L: [5, 6], R: [7, 8] } },
};
export function partOwnership(J, part) {
  const caps = partCapsules(J, part);
  if (part === 'head') return { caps, a: J.neck, b: J.headTop, both: false, codes: [0] };
  if (part === 'torso') return { caps, a: J.pelvis, b: J.neck, both: true, codes: [0] };
  const s = part.slice(-1), o = OWN[part.slice(0, -1)];
  return o ? { caps, a: J[o.from + s], b: J[o.to + s], both: o.both, codes: o.codes[s] } : null;
}

/**
 * One cloud from several lined-up scans (world points), detail first. items: [{ p, c?, rank, cell, codes?, own? }]:
 * rank (higher = more detailed: a hand scan over the whole body), cell (mm, thinning for that item), codes (each
 * point's part, as segment(): known for the anchor), own (for a part scan: partOwnership).
 * A point of a less detailed item is left out when
 *   - it's one of the parts a more detailed scan owns, inside its region, and past that scan's edge along the limb
 *     (toward the fingertips, toes, top of the head; for an arm, leg or torso scan between its two edges), by more
 *     than `band` mm: there the detailed scan is the whole surface, even where the pose differs (an open hand vs
 *     the whole-body scan's fist), or
 *   - a more detailed scan has a point within `cover` mm, except on the body side of that scan's edge and within
 *     `band` past it: nothing is taken away there, so the seam overlaps a little instead of thinning (a thin neck at
 *     the wrist would be taken for the wrist and shorten the arm).
 * Items of the same rank are pooled as before (two whole-body scans thicken the skin a little).
 * Returns { p, c (null unless every item has colours), from (item index per point) }.
 */
export function mergeClouds(items, { cover = 20, band = 50 } = {}) {
  const colored = items.length > 0 && items.every((x) => x.c);
  const ranks = [...new Set(items.map((x) => x.rank))].sort((a, b) => b - a);
  const higher = [];   // { tree, own, u, tmin, tmax } of the more detailed items already taken
  const P = [], C = [], F = [];
  // position along the limb, and which of SECTORS slices around it (the edge is found per slice: the anchor's limb axis
  // is only an estimate, so a straight cut across the real limb is a slanted ring along it, and a real scan's edge is
  // ragged anyway)
  const SECTORS = 12;
  const along = (h, x, y, z) => (x - h.own.a[0]) * h.u[0] + (y - h.own.a[1]) * h.u[1] + (z - h.own.a[2]) * h.u[2];
  const sector = (h, x, y, z) => {
    const v = [x - h.own.a[0], y - h.own.a[1], z - h.own.a[2]];
    const ang = Math.atan2(v3.dot(v, h.e2), v3.dot(v, h.e1));
    return Math.min(SECTORS - 1, Math.floor(((ang + Math.PI) / (2 * Math.PI)) * SECTORS));
  };
  for (const rank of ranks) {
    const taken = [];
    items.forEach((x, k) => {
      if (x.rank !== rank) return;
      const keep = [];
      for (let i = 0; i < x.p.length / 3; i++) {
        const px = x.p[i * 3], py = x.p[i * 3 + 1], pz = x.p[i * 3 + 2];
        let drop = false;
        for (const h of higher) {
          if (h.own) {
            // up to `band` past the detailed scan's edge both are kept: its points thin out at the edge, and taking
            // the other scan's away there would make a narrow neck that the wrist finder takes for the wrist
            const t = along(h, px, py, pz), s = sector(h, px, py, pz);
            if (t < h.tmin[s] + band) continue;
            if (h.own.both && t > h.tmax[s] - band) continue;   // the same at its far edge (an arm scan without the hand)
            const mine = x.codes && h.own.codes.includes(x.codes[i]) && inCapsules(h.own.caps, px, py, pz);
            if (mine) { drop = true; break; }
          }
          if (h.tree.nearest(px, py, pz, cover)[0] >= 0) { drop = true; break; }
        }
        if (!drop) keep.push(i);
      }
      const kp = pick(x.p, keep);
      const th = sampleIdx(kp, null, x.cell);
      const tp = pick(kp, th);
      P.push(tp);
      if (colored) C.push(pick(pick(x.c, keep), th));
      F.push(new Uint16Array(tp.length / 3).fill(k));
      taken.push({ p: tp, own: x.own || null });
    });
    for (const t of taken) {
      if (t.p.length < 3) continue;
      const h = { tree: new KdTree(t.p), own: t.own };
      if (t.own) {
        // the scan's extent along the limb in each slice around it (2nd-98th percentile of its points in the region, so
        // a stray point doesn't count); a slice it hardly shows owns nothing
        h.u = v3.norm(v3.sub(t.own.b, t.own.a));
        h.e1 = v3.norm(v3.cross(h.u, Math.abs(h.u[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
        h.e2 = v3.cross(h.u, h.e1);
        const ts = Array.from({ length: SECTORS }, () => []);
        for (let i = 0; i < t.p.length; i += 3) {
          const x = t.p[i], y = t.p[i + 1], z = t.p[i + 2];
          if (inCapsules(t.own.caps, x, y, z)) ts[sector(h, x, y, z)].push(along(h, x, y, z));
        }
        h.tmin = ts.map((a) => { a.sort((p, q) => p - q); return a.length >= 10 ? a[Math.floor(a.length * 0.02)] : Infinity; });
        h.tmax = ts.map((a) => (a.length >= 10 ? a[Math.floor(a.length * 0.98)] : -Infinity));
      }
      higher.push(h);
    }
  }
  const cat = (arrs, Type) => { const out = new Type(arrs.reduce((a, b) => a + b.length, 0)); let o = 0; for (const a of arrs) { out.set(a, o); o += a.length; } return out; };
  return { p: cat(P, Float32Array), c: colored ? Uint8Array.from(cat(C, Float32Array)) : null, from: cat(F, Uint16Array) };
}
