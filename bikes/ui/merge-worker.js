// The heavy steps of the Body model page (ui/body.js), off the main thread. See static/merge.js for the math.
//   { op: 'load', files: [{ name, buffer }], scale? }    -> { p, c, floorY, up, units, scale, cell, part, notes }
//   { op: 'place', src, dst, upright }                   -> { T, rms, inliers, score }: a scan of one body part onto
//                                                           that part of the anchor (dst: its points of that part)
//   { op: 'isolate', p, seed, floorY }                   -> { mask }
//   { op: 'align', src, dst, T?, auto, upright, srcFloor } -> { T, rms, inliers }
//   { op: 'dist', p, T, dst }                            -> { d }
//   { op: 'measure', bodies: [{ key, p, c }] }           -> { results: [{ key, measurements, scan? } | { key, error }] }
//   { op: 'noise', sets: [p], shared, k }               -> { scores: [Float32Array] } (shared: all sets as one reference)
//   { op: 'limbs', anchor: { p, fix }, src?: { p, fix }, limbs } -> skeletons, parts and limb turns (see limbs())
import { parseScan, surfacePoints, thinCloud, finishScan, decodeTextures, ScanError, prepareScan, findLandmarks } from '../scan.js';
import { toMM, upright, findFloor, isolate, KdTree, icp, roughAlign, distances, skeleton, withEnds, segment, alignLimbs,
  affine, invertAffine, JOINTS, LIMBS, v3, noiseScores, loadCell, guessPart, partJoints, placePart } from '../merge.js';

const LIMIT = 700000;   // points kept per scan for viewing and editing (a garage at 6 mm is ~300k)

const UNITS = { 1000: 'metres', 10: 'centimetres', 1: 'millimetres' };
/**
 * scale: mm per file unit when you chose it; otherwise GLB is metres (the glTF standard), an STL that isn't tiny is
 * millimetres (the 3D-printing habit), and other files are guessed from their size (toMM: right for people and
 * rooms, but a foot in mm or a hand in cm can look 10× too big or small, so the page lets you change it).
 */
async function load(files, chosen = null) {
  const parsed = parseScan(files);
  const notes = parsed.textures.length && typeof createImageBitmap === 'function' ? await decodeTextures(parsed) : [];
  const ext = (files.find((f) => /\.(ply|obj|stl|glb)$/i.test(f.name))?.name.match(/\.(\w+)$/)?.[1] || '').toLowerCase();
  const guess = toMM(parsed.positions).scale;
  const scale = chosen || (ext === 'glb' ? 1000 : ext === 'stl' && guess !== 1000 ? 1 : guess);
  // a scan of one body part keeps 2 mm detail, a person or a room 6 mm
  const cell = loadCell(Float32Array.from(parsed.positions, (v) => v * scale));
  let cl = thinCloud(surfacePoints(parsed, scale, cell), cell);
  for (let c = cell + 2; cl.p.length / 3 > LIMIT; c += 3) cl = thinCloud(cl, c);
  const up = upright(cl.p);
  return { p: cl.p, c: cl.c, floorY: findFloor(cl.p), up, units: UNITS[scale], scale, cell, part: guessPart(cl.p), notes };
}

const mapPts = (F, p) => {
  const out = new Float32Array(p.length), M = F.M, t = F.t;
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i], y = p[i + 1], z = p[i + 2];
    out[i] = M[0] * x + M[1] * y + M[2] * z + t[0];
    out[i + 1] = M[3] * x + M[4] * y + M[5] * z + t[1];
    out[i + 2] = M[6] * x + M[7] * y + M[8] * z + t[2];
  }
  return out;
};

/**
 * Skeletons and parts for the anchor (and a scan lined up with it), all in world coordinates (mm).
 * Both use the anchor's canonical frame (its up, forward and left), so "left arm" means the same arm in both scans
 * even if one scan's facing would be guessed differently on its own. fix: { joint: world xyz } corrections.
 */
function limbs({ anchor, src, limbs: which }) {
  const prep = prepareScan({ positions: anchor.p, colors: null, triangles: null, cornerUV: null, triTex: null, textures: [], flipV: false });
  const F = prep.frame, inv = invertAffine(F);
  const skel = (canon, fix) => {
    const J = skeleton(findLandmarks(canon));
    for (const [k] of JOINTS) if (fix?.[k]) J[k] = affine(F, fix[k]);
    return withEnds(J, J.H);
  };
  // the joints, the hand ends, and the extra points for body-part regions (toes, pelvis, neck, top of the head)
  const toWorld = (J) => {
    const x = partJoints(J);
    return Object.fromEntries(JOINTS.map(([k]) => [k, affine(inv, J[k])]).concat(['handL', 'handR'].map((k) => [k, affine(inv, J[k])]),
      Object.entries(x).map(([k, v]) => [k, affine(inv, v)])));
  };
  const Ja = skel(prep.points, anchor.fix);
  const aCanon = mapPts(F, anchor.p);
  const aSeg = segment(aCanon, Ja);
  const out = { anchor: { J: toWorld(Ja), codes: aSeg.codes, H: Ja.H } };
  if (src) {
    // the scan's own joints only give a first guess of each limb's direction (they're unreliable with the arms down)
    let guess = null;
    try {
      const Js = toWorld(skel(mapPts(F, src.p), null));
      guess = Object.fromEntries(Object.entries(LIMBS).map(([k, L]) => [k, v3.sub(Js[L.end], Js[L.root])]));
    } catch { guess = null; }
    const r = alignLimbs({ p: src.p, guess }, { p: anchor.p, codes: aSeg.codes, J: { ...out.anchor.J, H: Ja.H } }, which);
    out.src = { codes: r.codes, w: r.w, T: r.T, report: r.report };
  }
  return out;
}

self.onmessage = async (e) => {
  const m = e.data;
  try {
    let r;
    if (m.op === 'load') r = await load(m.files, m.scale);
    else if (m.op === 'place') r = placePart(m.src, new KdTree(m.dst), { upright: m.upright });
    else if (m.op === 'isolate') r = { mask: isolate(m.p, m.seed, { floorY: m.floorY }) };
    else if (m.op === 'align') {
      const tree = new KdTree(m.dst);
      r = m.auto ? roughAlign(m.src, tree, { upright: m.upright, srcFloor: m.srcFloor })
                 : icp(m.src, tree, { T: m.T, upright: m.upright, maxD: 80, keep: m.keep ?? 0.7 });
    } else if (m.op === 'dist') r = { d: distances(m.p, m.T, new KdTree(m.dst)) };
    else if (m.op === 'measure') {
      r = { results: m.bodies.map(({ key, p, c, keep }) => {
        try {
          const s = finishScan({ positions: p, colors: c, triangles: null, cornerUV: null, triTex: null, textures: [], flipV: false });
          return { key, measurements: s.measurements, scan: keep ? s : undefined };
        } catch (err) {
          return { key, error: err instanceof ScanError ? err.message : `Couldn't measure: ${err.message}` };
        }
      }) };
    } else if (m.op === 'limbs') r = limbs(m);
    else if (m.op === 'noise') {
      let tree = null;
      if (m.shared) {
        const all = new Float32Array(m.sets.reduce((a, p) => a + p.length, 0));
        let o = 0;
        for (const p of m.sets) { all.set(p, o); o += p.length; }
        tree = new KdTree(all);
      }
      r = { scores: m.sets.map((p) => noiseScores(p, p, { k: m.k, tree: tree ?? new KdTree(p) })) };
    }
    else throw new Error(`unknown op ${m.op}`);
    self.postMessage({ id: m.id, ...r });
  } catch (err) {
    self.postMessage({ id: m.id, error: err instanceof ScanError ? err.message : `Something went wrong: ${err.message}` });
  }
};
