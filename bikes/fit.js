// Bike-fit math: body -> saddle and hand targets, cockpit (stem/spacers/bar) -> hood position, rider pose by
// inverse kinematics, joint angles and strain against published fit ranges, and frame-size recommendations.
//
// Pure functions: no DOM, no three.js. Units mm and degrees. Coordinates are the side view used by
// framePoints() in frame.js: x forward, y up, bottom bracket (BB) center at (0, 0). For the 3D rider, z is the
// lateral distance from the bike's center plane, + = rider's right (drive) side.
// Crank angle: 0 = drive-side pedal at the top (TDC), 90 = forward and level, 180 = bottom (BDC).
// Numbers and their sources live in fit-data.js; FIT.md explains the methods. Not medical advice: NOT_MEDICAL.
import { framePoints, rowFor } from './frame.js';
import {
  ANTHRO, MODEL, STYLES, FLEXIBILITY, RANGES, PARTS, STEM_GRID, SADDLE_ADJUST, CRANKS, VERDICT, STANDOVER,
  NOT_MEDICAL, SOURCES, SHORT_BAR, STYLE_CATEGORIES,
} from './fit-data.js';

export { NOT_MEDICAL, SOURCES, STYLES, RANGES, PARTS, VERDICT };

// ---------- 2D vector helpers ----------
const rad = (d) => (d * Math.PI) / 180;
const deg = (r) => (r * 180) / Math.PI;
const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const mul = (a, k) => [a[0] * k, a[1] * k];
const len = (a) => Math.hypot(a[0], a[1]);
const unit = (a) => mul(a, 1 / (len(a) || 1));
const dist = (a, b) => len(sub(a, b));
const polar = (r, d) => [r * Math.cos(rad(d)), r * Math.sin(rad(d))];
const heading = (a) => deg(Math.atan2(a[1], a[0]));
const rot = (a, d) => {
  const c = Math.cos(rad(d)), s = Math.sin(rad(d));
  return [a[0] * c - a[1] * s, a[0] * s + a[1] * c];
};
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const round1 = (v) => Math.round(v * 10) / 10;

/** Interior angle at b (degrees) between the segments b->a and b->c. */
export function angleAt(a, b, c) {
  const u = sub(a, b), v = sub(c, b);
  return deg(Math.acos(clamp((u[0] * v[0] + u[1] * v[1]) / ((len(u) * len(v)) || 1), -1, 1)));
}

/**
 * Two-link inverse kinematics in 2D. Root a, end b, link lengths l1 (a->joint) and l2 (joint->b).
 * side +1 puts the joint counter-clockwise from a->b (a knee: forward of hip->ankle), -1 clockwise
 * (an elbow: below shoulder->hand). If b is out of reach the chain points straight at it and gap > 0.
 * @returns {{joint: number[], end: number[], gap: number}} end = where the chain actually ends.
 */
export function twoLink(a, b, l1, l2, side) {
  const d = dist(a, b), dir = unit(sub(b, a));
  const dc = clamp(d, Math.abs(l1 - l2) + 1e-6, l1 + l2);
  const cosA = clamp((l1 * l1 + dc * dc - l2 * l2) / (2 * l1 * dc), -1, 1);
  const joint = add(a, mul(rot(dir, side * deg(Math.acos(cosA))), l1));
  const end = d > l1 + l2 ? add(a, mul(dir, l1 + l2)) : b;
  return { joint, end, gap: Math.max(0, d - (l1 + l2)) };
}

// Upper (side +1) or lower intersection of circles (c0, r0) and (c1, r1); null if they don't meet.
function circles(c0, r0, c1, r1, side) {
  const d = dist(c0, c1);
  if (d > r0 + r1 || d < Math.abs(r0 - r1) || d === 0) return null;
  const a = (r0 * r0 - r1 * r1 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, r0 * r0 - a * a));
  const u = unit(sub(c1, c0));
  return add(add(c0, mul(u, a)), mul([-u[1], u[0]], side * h));
}

// ---------- body ----------

/**
 * Fill in a body from what was measured. Only `inseam` (or only `height`) is required.
 * @param {object} body
 * @param {number} [body.height] standing height, mm
 * @param {number} [body.inseam] cycling inseam (floor to crotch, book pressed up firmly), mm
 * @param {number} [body.torso] sternal notch height minus inseam, mm (Competitive Cyclist style)
 * @param {number} [body.arm] shoulder (acromion) to the middle of a closed fist, arm hanging, mm
 * @param {number} [body.shoulder_width] biacromial breadth, mm
 * @param {'low'|'mid'|'high'} [body.flexibility='mid'] hamstring/lower-back flexibility
 * @param {number} [body.foot_length] mm; or body.shoe_eu (EU shoe size)
 * @returns {object} every field filled, plus `derived` (names filled from proportions) and `seg`
 *   (segment lengths for the pose: thigh, shank, upperArm, forearm (elbow to grip), hipShoulder, ...).
 * Missing values come from Winter/Drillis-Contini height ratios (fit-data.js ANTHRO). Throws RangeError on
 * values that look wrong (e.g. centimetres).
 */
export function completeBody(body = {}) {
  const b = { ...body };
  const derived = [];
  const pos = (v) => typeof v === 'number' && v > 0;
  if (!pos(b.inseam) && !pos(b.height)) throw new RangeError('Need at least an inseam or a height (mm).');
  if (!pos(b.height)) { b.height = Math.round(b.inseam / ANTHRO.inseam); derived.push('height'); }
  if (!pos(b.inseam)) { b.inseam = Math.round(b.height * ANTHRO.inseam); derived.push('inseam'); }
  if (b.height < 1200 || b.height > 2200) throw new RangeError(`Height ${b.height} mm is out of range (1200-2200 mm; centimetres?).`);
  const r = b.inseam / b.height;
  if (r < 0.38 || r > 0.56) throw new RangeError(`Inseam ${b.inseam} mm is ${Math.round(r * 100)}% of height; expected 38-56%.`);
  const H = b.height;
  const armStd = (ANTHRO.upperArm + ANTHRO.forearm + MODEL.gripFromWrist * ANTHRO.hand) * H;
  if (!pos(b.torso)) { b.torso = Math.round(ANTHRO.shoulder * H - b.inseam); derived.push('torso'); }
  if (!pos(b.arm)) { b.arm = Math.round(armStd); derived.push('arm'); }
  if (!pos(b.shoulder_width)) { b.shoulder_width = Math.round(ANTHRO.shoulderWidth * H); derived.push('shoulder_width'); }
  if (!pos(b.foot_length)) {
    b.foot_length = pos(b.shoe_eu) ? Math.round((b.shoe_eu * 20) / 3 - 15) : Math.round(ANTHRO.footLength * H);
    if (!pos(b.shoe_eu)) derived.push('foot_length');
  }
  if (!b.flexibility) b.flexibility = 'mid';
  if (!FLEXIBILITY[b.flexibility]) throw new RangeError(`flexibility must be one of ${Object.keys(FLEXIBILITY)}`);
  for (const k of ['torso', 'arm']) {
    if (b[k] < 0.2 * H || b[k] > 0.5 * H) throw new RangeError(`${k} ${b[k]} mm looks wrong for height ${H} mm.`);
  }

  const legScale = b.inseam / (ANTHRO.inseam * H);  // long or short legs for the height
  const armScale = b.arm / armStd;
  const hipAboveCrotch = (ANTHRO.hip - ANTHRO.inseam) * H * legScale;
  // A body scan (static/scan.js) measures knee and ankle heights; the hip joint can't be seen, so it stays estimated.
  const scan = b.scan || {};
  const hipY = ANTHRO.hip * H * legScale;
  const kneeY = scan.knee_height > 0.22 * H && scan.knee_height < 0.34 * H ? scan.knee_height : ANTHRO.knee * H * legScale;
  const ankleY = scan.ankle_height > 0.02 * H && scan.ankle_height < 0.08 * H ? scan.ankle_height : ANTHRO.ankle * H * legScale;
  if (scan.shape) b.shape = scan.shape;
  b.seg = {
    thigh: hipY - kneeY,
    shank: kneeY - ankleY,
    ankleHeight: ankleY + MODEL.ankleAboveSpindle,  // ankle joint above the pedal spindle, foot level
    ballToAnkle: MODEL.ballToAnkle * b.foot_length,
    toeAhead: MODEL.toeAhead * b.foot_length + MODEL.shoeToe,
    hipShoulder: b.torso - hipAboveCrotch,
    upperArm: ANTHRO.upperArm * H * armScale,
    forearm: (ANTHRO.forearm + MODEL.gripFromWrist * ANTHRO.hand) * H * armScale,  // elbow to grip center
    wristToGrip: MODEL.gripFromWrist * ANTHRO.hand * H * armScale,
    head: ANTHRO.headCenter * H,
    hipUp: MODEL.hipAboveSaddle * H,
    hipBack: MODEL.hipBehindSaddle * H,
    hipZ: (MODEL.hipJointSpacing * H) / 2,
    shoulderZ: b.shoulder_width / 2 - 0.02 * H,  // joint centers sit inside the acromion
  };
  b.derived = derived;
  return b;
}

function styleOf(style) {
  const s = STYLES[style];
  if (!s) throw new RangeError(`style must be one of ${Object.keys(STYLES)}`);
  return s;
}

/** Suggested crank length (mm) for an inseam (mm), from the common industry table in fit-data.js. */
export function crankFor(inseam) {
  return CRANKS.find((c) => inseam < c.below).crank;
}

// ---------- legs ----------
const footAngle = (theta) => MODEL.footAngleMean - MODEL.footAngleSwing * Math.cos(rad(theta));

/** Pedal spindle position for a crank length and crank angle (0 = top, 90 = forward). */
export function pedalAt(crank, theta) {
  return [crank * Math.sin(rad(theta)), crank * Math.cos(rad(theta))];
}

// The foot on the pedal. seg.cleatFore: how far the ball of the foot sits ahead of the spindle along the sole
// (0 = ball over the spindle; positive = cleat moved back, 'midfoot'), which moves the ankle and toe forward too.
function foot(pedal, theta, seg) {
  const a = footAngle(theta);
  const along = [Math.cos(rad(a)), -Math.sin(rad(a))];  // heel -> toe, toe down by a
  const up = [Math.sin(rad(a)), Math.cos(rad(a))];
  const ball = add(pedal, mul(along, seg.cleatFore || 0));
  const ankle = add(sub(ball, mul(along, seg.ballToAnkle)), mul(up, seg.ankleHeight));
  return { ankle, ball, toe: add(ball, mul(along, seg.toeAhead)), heel: sub(ankle, mul(along, seg.ballToAnkle * 0.55)), angle: a };
}
/** The body's segments with the setup's cleat position (setup.cleat.fore, mm). */
const withCleat = (seg, setup) => (setup?.cleat?.fore ? { ...seg, cleatFore: clamp(setup.cleat.fore, -20, 40) } : seg);

function leg(hip, crank, theta, seg) {
  const pedal = pedalAt(crank, theta);
  const f = foot(pedal, theta, seg);
  const ik = twoLink(hip, f.ankle, seg.thigh, seg.shank, 1);
  return { pedal, ball: f.ball, ankle: ik.end, knee: ik.joint, toe: f.toe, heel: f.heel, footAngle: f.angle, gap: ik.gap,
    kneeAngle: angleAt(hip, ik.joint, ik.end) };
}

const hipFrom = (saddle, seg) => [saddle[0] - seg.hipBack, saddle[1] + seg.hipUp];

// ---------- saddle ----------

/**
 * Saddle-height point (top of the saddle where saddle height is measured) for a frame.
 * @param {object} frameRow geometry row (rowFor(model, i))
 * @param {number} saddleHeight BB center to saddle top, mm
 * @param {number|null} [setback] horizontal distance of that point behind the BB, mm; null = on the seat tube line
 * @returns {{point:number[], nose:number[], setback:number, noseSetback:number, effectiveSeatAngle:number,
 *   postOffset:number, fits:boolean, note:string}} postOffset: how far the saddle sits behind where a
 *   zero-offset post with centered rails puts it (+ back, - forward); fits = within rails + setback posts.
 */
export function saddlePoint(frameRow, saddleHeight, setback = null) {
  const sta = rad(frameRow.seat_tube_angle);
  let point, postOffset = 0;
  if (setback == null) {
    point = [-saddleHeight * Math.cos(sta), saddleHeight * Math.sin(sta)];
  } else {
    const sb = clamp(setback, -saddleHeight * 0.3, saddleHeight * 0.6);
    point = [-sb, Math.sqrt(saddleHeight ** 2 - sb ** 2)];
    postOffset = sb - point[1] / Math.tan(sta);
  }
  const fits = postOffset >= SADDLE_ADJUST.forward && postOffset <= SADDLE_ADJUST.back;
  let note = 'Zero-offset post, rails centered.';
  if (postOffset > SADDLE_ADJUST.back) note = `Saddle needs to go ${Math.round(postOffset)} mm back: more than rails and a setback post allow.`;
  else if (postOffset > 20) note = `About ${Math.round(postOffset)} mm back: a 20-25 mm setback post.`;
  else if (postOffset > 5) note = `${Math.round(postOffset)} mm back: slide the rails or use a setback post.`;
  else if (postOffset < SADDLE_ADJUST.forward) note = `Saddle needs to go ${Math.round(-postOffset)} mm forward: more than the rails allow.`;
  else if (postOffset < -5) note = `${Math.round(-postOffset)} mm forward on the rails.`;
  return {
    point, nose: [point[0] + MODEL.saddleNoseAhead, point[1]], setback: -point[0],
    noseSetback: -point[0] - MODEL.saddleNoseAhead,
    effectiveSeatAngle: deg(Math.atan2(point[1], -point[0])), postOffset, fits, note,
  };
}

// ---------- targets ----------

/**
 * Fit targets for a body and riding style, independent of any frame.
 * Saddle height: median of LeMond 0.883 x inseam, Hamley 109% (pedal-based, so crank-aware) and the pose model's
 * 35 deg knee flexion at the bottom; each is reported in `methods`.
 * Setback: knee joint over the pedal by the style's KOPS offset with the crank forward.
 * Hands: torso at the style's back angle, arms at its shoulder angle with a slight elbow bend.
 * @param {object} body see completeBody
 * @param {'race'|'endurance'|'gravel'|'comfort'} style
 * @returns {object} {body, style, crank, saddleHeight, methods, setback, noseSetback, effectiveSeatAngle,
 *   saddle, hip, shoulder, hoods, hoodReach, hoodStack, saddleToHoods:{reach, drop}, backAngle, shoulderAngle,
 *   elbowAngle, kneeAtBDC, notes}; points relative to the BB.
 */
export function fitTargets(body, style = 'endurance') {
  const b = completeBody(body);
  const st = styleOf(style);
  const flex = FLEXIBILITY[b.flexibility];
  const seg = b.seg;
  const crank = crankFor(b.inseam);
  const lemond = 0.883 * b.inseam;
  const hamley = 1.09 * b.inseam - crank;
  const kneeMethod = kneeAngleHeight(crank, seg, st.kneeOverPedal, 145);
  const saddleHeight = Math.round([lemond, hamley, kneeMethod].sort((x, y) => x - y)[1]);

  const setback = kopsSetback(saddleHeight, crank, seg, st.kneeOverPedal);
  const saddle = [-setback, Math.sqrt(saddleHeight ** 2 - setback ** 2)];
  const hip = hipFrom(saddle, seg);
  const kneeAtBDC = stroke(hip, crank, seg).kneeExtension;

  const backAngle = st.backTarget + flex.back;
  const shoulder = add(hip, polar(seg.hipShoulder, backAngle));
  const d2 = armReach2D(seg, st.elbow, PARTS.bar_width);
  const shoulderAngle = st.shoulder - flex.back / 2;
  const hoods = add(shoulder, polar(d2, backAngle + 180 + shoulderAngle));
  // Keep the saddle-to-hood drop inside the style's usual range (small riders' arms otherwise put the hoods
  // above the saddle for endurance, and strain() would flag the very fit it recommends).
  // A margin of the good-fit error keeps a good frame's actual hoods inside the range too.
  const drop = saddle[1] - hoods[1];
  const margin = Math.min(VERDICT.good.error, (st.handDrop[1] - st.handDrop[0]) / 4);
  const clampedDrop = clamp(drop, st.handDrop[0] + margin, st.handDrop[1] - margin);
  hoods[1] += drop - clampedDrop;
  const dropClamped = Math.abs(drop - clampedDrop) > 0.01;
  return {
    body: b, style, crank, saddleHeight,
    methods: {
      lemond: Math.round(lemond), hamley: Math.round(hamley), kneeAngle: Math.round(kneeMethod),
      note: 'Saddle height is the median of three methods: LeMond 0.883 x inseam, Hamley 109% of inseam from the ' +
        'pedal, and the height that gives 35 deg of knee flexion at the bottom in the pose model. They agree within ' +
        'about 10 mm for average proportions; LeMond ignores crank length, so it runs high for short legs on long cranks.',
    },
    setback, noseSetback: setback - MODEL.saddleNoseAhead,
    effectiveSeatAngle: deg(Math.atan2(saddle[1], setback)),
    saddle, hip, shoulder, hoods, hoodReach: hoods[0], hoodStack: hoods[1],
    saddleToHoods: { reach: hoods[0] - saddle[0], drop: saddle[1] - hoods[1] },
    backAngle, shoulderAngle, elbowAngle: st.elbow, kneeAtBDC, dropClamped,
    notes: [
      `${st.label}: back about ${backAngle} deg from horizontal (${b.flexibility} flexibility).`,
      `Crank ${crank} mm for a ${b.inseam} mm inseam; shorter opens the hip at the top of the stroke.`,
      ...(b.derived.length ? [`Estimated from height: ${b.derived.join(', ')}.`] : []),
    ],
  };
}

// Side-view distance shoulder -> grip for an elbow angle, given the lateral offset shoulder vs hands.
function armReach2D(seg, elbow, barWidth) {
  const d3sq = seg.upperArm ** 2 + seg.forearm ** 2 - 2 * seg.upperArm * seg.forearm * Math.cos(rad(elbow));
  const dz = seg.shoulderZ - barWidth / 2;
  return Math.sqrt(Math.max(1, d3sq - dz * dz));
}

// Setback (saddle point behind BB) that puts the knee joint `offset` mm from the spindle with the crank forward.
function kopsSetback(h, crank, seg, offset) {
  let lo = -50, hi = 0.5 * h;
  for (let i = 0; i < 50; i++) {
    const sb = (lo + hi) / 2;
    const hip = hipFrom([-sb, Math.sqrt(h * h - sb * sb)], seg);
    const l = leg(hip, crank, 90, seg);
    if (l.knee[0] - l.pedal[0] > offset) lo = sb; else hi = sb;  // knee too far forward -> move back
  }
  return Math.round((lo + hi) / 2);
}

// Saddle height giving `target` interior knee angle at full extension (with the KOPS setback for each height).
function kneeAngleHeight(crank, seg, offset, target) {
  let lo = 500, hi = 1100;
  for (let i = 0; i < 40; i++) {
    const h = (lo + hi) / 2;
    const sb = kopsSetback(h, crank, seg, offset);
    const ext = stroke(hipFrom([-sb, Math.sqrt(h * h - sb * sb)], seg), crank, seg).kneeExtension;
    if (ext < target) lo = h; else hi = h;
  }
  return (lo + hi) / 2;
}

// Leg angles over a full crank revolution (5 deg steps), hip fixed.
function stroke(hip, crank, seg, shoulder = null) {
  let kneeExtension = -1, kneeExtensionAt = 0, kneeFlexionTop = 999, kneeFlexionAt = 0, hipClosed = 999, legGap = 0;
  for (let th = 0; th < 360; th += 5) {
    const l = leg(hip, crank, th, seg);
    if (l.kneeAngle > kneeExtension) { kneeExtension = l.kneeAngle; kneeExtensionAt = th; }
    if (l.kneeAngle < kneeFlexionTop) { kneeFlexionTop = l.kneeAngle; kneeFlexionAt = th; }
    if (shoulder) hipClosed = Math.min(hipClosed, angleAt(shoulder, hip, l.knee));
    legGap = Math.max(legGap, l.gap);
  }
  return { kneeExtension, kneeExtensionAt, kneeFlexionTop, kneeFlexionAt, hipClosed: shoulder ? hipClosed : null, legGap };
}

// ---------- cockpit ----------

/**
 * Where the stem, bar, hoods and drops end up on a frame.
 * @param {object} frameRow geometry row
 * @param {object} [parts] any of PARTS: spacers_mm, stem_length, stem_angle (deg vs perpendicular to the steerer,
 *   negative = down), stem_stack, headset_cap_mm, bar_reach, bar_drop, bar_width, hood_ahead, hood_up, drops_back,
 *   steerer (uncut length above the head tube)
 * @returns {object} {parts, headTubeTop, capTop, stemClamp, steererTop, bar, hoods, drops, stemRise (deg above
 *   horizontal), barReach, barStack, hoodReach, hoodStack, dropReach, dropStack, warnings}; points from the BB.
 *   barReach/barStack = "handlebar reach/stack" (bar clamp center); hoodReach/hoodStack = hood grip point.
 */
export function cockpit(frameRow, parts = {}) {
  const p = { ...PARTS, ...parts };
  const hta = frameRow.head_tube_angle;
  const up = [-Math.cos(rad(hta)), Math.sin(rad(hta))];
  const fwd = [Math.sin(rad(hta)), Math.cos(rad(hta))];
  const headTubeTop = [frameRow.reach, frameRow.stack];
  const capTop = add(headTubeTop, mul(up, p.headset_cap_mm));
  const stemBottom = add(capTop, mul(up, p.spacers_mm));
  const stemClamp = add(stemBottom, mul(up, p.stem_stack / 2));
  const steererTop = add(stemBottom, mul(up, p.stem_stack));
  const stemDir = rot(fwd, p.stem_angle);
  const bar = add(stemClamp, mul(stemDir, p.stem_length));
  const hoods = add(bar, [p.bar_reach + p.hood_ahead, p.hood_up]);
  const drops = add(bar, [p.bar_reach - p.drops_back, -p.bar_drop]);
  const warnings = [];
  const steererUsed = p.headset_cap_mm + p.spacers_mm + p.stem_stack;
  if (p.steerer != null && steererUsed > p.steerer) {
    warnings.push(`Needs ${Math.round(steererUsed)} mm of steerer above the head tube; it has ${p.steerer} mm.`);
  }
  if (p.spacers_mm > 40) warnings.push(`${p.spacers_mm} mm of spacers: most carbon steerers allow 30-40 mm.`);
  return {
    parts: p, headTubeTop, capTop, stemClamp, steererTop, bar, hoods, drops, steererUsed,
    stemRise: heading(stemDir),
    barReach: bar[0], barStack: bar[1], hoodReach: hoods[0], hoodStack: hoods[1], dropReach: drops[0], dropStack: drops[1],
    warnings,
  };
}

/**
 * Best stem length/angle and spacer stack to put the hoods on a target.
 * Verdict first (VERDICT in fit-data.js): the solver looks for a good setup (normal parts, small error), then an ok
 * one, and only then the closest poor one; within a verdict it minimises error plus a small pull toward the neutral
 * 105 mm -6 deg stem on 15 mm of spacers.
 * @param {object} frameRow geometry row
 * @param {object} target fitTargets() result, or anything with hoods: [x, y] (and optionally style, body)
 * @param {object} [constraints] {lengths, angles, spacers} grids (defaults STEM_GRID), parts: fixed other parts
 *   (bar reach, cap...), maxSpacers, barReaches (bar reach options when parts.bar_reach isn't fixed)
 * @returns {object} {verdict: 'good'|'ok'|'poor', error (mm), dx (+ = hoods beyond target), dy (+ = too high),
 *   setup: {stem_length, stem_angle, spacers_mm, bar_reach?}, cockpit, unusual: [plain-language parts], neutral
 *   (distance from the neutral setup, mm-equivalents), cost, reasons: [plain-language strings]}
 */
export function solveCockpit(frameRow, target, constraints = {}) {
  const g = { ...STEM_GRID, ...constraints };
  const fixed = { ...(constraints.parts || {}) };
  const spacers = g.spacers.filter((s) => s <= (constraints.maxSpacers ?? Infinity));
  const bars = fixed.bar_reach != null ? [null] : (constraints.barReaches ?? barReachesFor(target));
  const goal = target.hoods;
  const style = target.style;
  // The search runs ~300 setups per frame size (thousands of sizes in recommend()), so it works on plain numbers:
  // the hood point is the head tube top + the steerer direction x (cap + spacers + half the stem's stack) + the stem
  // + the bar's hood offset (exactly as cockpit() adds them), and the verdict comes from verdictTier (classifySetup
  // without its wording). The winner is then rebuilt with cockpit() and classifySetup().
  const p0 = { ...PARTS, ...fixed };
  const hta = frameRow.head_tube_angle;
  const up = [-Math.cos(rad(hta)), Math.sin(rad(hta))];
  const fwd = [Math.sin(rad(hta)), Math.cos(rad(hta))];
  const dirs = g.angles.map((A) => rot(fwd, A));
  const tierOf = verdictTier(style, target.body?.height);
  let best = null;
  for (const bar of bars) {
    const shortBar = bar != null && bar !== PARTS.bar_reach;
    const barReach = shortBar ? bar : p0.bar_reach;
    for (const L of g.lengths) {
      for (let ai = 0; ai < g.angles.length; ai++) {
        const A = g.angles[ai], d = dirs[ai];
        for (const S of spacers) {
          const k = p0.headset_cap_mm + S + p0.stem_stack / 2;
          const hx = frameRow.reach + up[0] * k + d[0] * L + barReach + p0.hood_ahead;
          const hy = frameRow.stack + up[1] * k + d[1] * L + p0.hood_up;
          const dx = hx - goal[0], dy = hy - goal[1];
          const error = Math.hypot(dx, dy);
          const tier = tierOf(L, A, S, error);
          const neutral = neutralDistance({ stem_length: L, stem_angle: A, spacers_mm: S });
          const cost = error + g.neutralPenalty * neutral + (shortBar ? SHORT_BAR.penalty : 0);
          if (!best || tier < best.tier || (tier === best.tier && cost < best.cost)) {
            best = { tier, cost, error, dx, dy, neutral, L, A, S, bar: shortBar ? bar : null };
          }
        }
      }
    }
  }
  {
    const setup = { stem_length: best.L, stem_angle: best.A, spacers_mm: best.S };
    if (best.bar != null) setup.bar_reach = best.bar;
    const c = cockpit(frameRow, { ...fixed, ...setup });
    const dx = c.hoods[0] - goal[0], dy = c.hoods[1] - goal[1];
    best = { ...best, setup, cockpit: c, dx, dy, error: Math.hypot(dx, dy), ...classifySetup(setup, Math.hypot(dx, dy), style, target.body?.height) };
  }
  const { setup, dx, dy, error, verdict, unusual } = best;
  const reasons = [];
  const maxL = Math.max(...g.lengths), minL = Math.min(...g.lengths);
  const maxA = Math.max(...g.angles), minA = Math.min(...g.angles), maxS = Math.max(...spacers), minS = Math.min(...spacers);
  const stemText = `${setup.stem_length} mm ${setup.stem_angle > 0 ? '+' : ''}${setup.stem_angle} deg stem with ${setup.spacers_mm} mm of spacers` +
    (setup.bar_reach != null ? ` and a short-reach (${setup.bar_reach} mm) bar` : '');
  if (verdict === 'good') {
    reasons.push(`A ${stemText} puts the hoods within ${Math.round(error)} mm of your target.`);
  } else if (verdict === 'ok') {
    reasons.push(`A ${stemText} gets the hoods within ${Math.round(error)} mm of your target.`);
    if (unusual.length) reasons.push(`Needs ${unusual.join(' and ')}.`);
  } else {
    reasons.push(`Closest is a ${stemText}: the hoods are still ${Math.round(error)} mm from your target.`);
    if (error <= VERDICT.ok.error && unusual.length) reasons.push(`That needs ${unusual.join(' and ')}: too far from normal parts.`);
  }
  const tol = VERDICT.good.error;
  if (Math.abs(dx) > tol) {
    if (dx < 0) reasons.push(`Hoods ${Math.round(-dx)} mm short of your reach${setup.stem_length === maxL ? ` even with a ${maxL} mm stem: the frame is short for you` : ''}.`);
    else reasons.push(`Hoods ${Math.round(dx)} mm too far forward${setup.stem_length === minL ? ` even with a ${minL} mm stem: the frame is long for you` : ''}.`);
  }
  if (Math.abs(dy) > tol) {
    if (dy < 0) reasons.push(`Hoods ${Math.round(-dy)} mm too low${setup.spacers_mm === maxS && setup.stem_angle === maxA ? ` even with ${maxS} mm of spacers and a +${maxA} deg stem: the stack is low for you` : ''}.`);
    else reasons.push(`Hoods ${Math.round(dy)} mm too high${setup.spacers_mm === minS && setup.stem_angle === minA ? ` even slammed with a ${minA} deg stem: the stack is high for you` : ''}.`);
  }
  return { verdict, error, dx, dy, setup, cockpit: best.cockpit, unusual, neutral: best.neutral, cost: best.cost, reasons };
}

// Bar reach options for a target: a short-reach bar too for small riders (SHORT_BAR).
function barReachesFor(target) {
  const h = target.body?.height;
  return h != null && h <= SHORT_BAR.maxHeight ? [PARTS.bar_reach, SHORT_BAR.reach] : [PARTS.bar_reach];
}

/** Distance of a stem/spacer setup from VERDICT.neutral, in mm-equivalents (stem mm + spacer mm + degMM x deg). */
export function neutralDistance(setup) {
  const n = VERDICT.neutral;
  return Math.abs(setup.stem_length - n.stem_length) + Math.abs(setup.spacers_mm - n.spacers_mm) +
    VERDICT.degMM * Math.abs(setup.stem_angle - n.stem_angle);
}

/**
 * Verdict for a stem/spacer setup with a given hood error (VERDICT rules).
 * @param {number} [height] rider height (mm): small riders get the VERDICT.small stem ranges
 * @returns {{verdict: 'good'|'ok'|'poor', unusual: string[]}} unusual = parts outside the good ranges
 */
/** classifySetup's verdict as a rank (RANK: good 0, ok 1, poor 2) from plain numbers, for the search loop. */
function verdictTier(style, height = null) {
  const small = height != null && height <= VERDICT.small.maxHeight;
  const G = small ? { ...VERDICT.good, lengths: VERDICT.small.good } : VERDICT.good;
  const O = small ? { ...VERDICT.ok, lengths: VERDICT.small.ok } : VERDICT.ok;
  const relaxed = VERDICT.relaxed[style] || [];
  return (L, A, S, error) => {
    let unusual = 0;
    if (L > G.lengths[1]) unusual++;
    if (L < G.lengths[0]) unusual++;
    if ((A < G.angles[0] || A > G.angles[1]) && !relaxed.includes(A)) unusual++;
    if (S > G.spacers[1]) unusual++;
    if (S < G.spacers[0]) unusual++;
    if (VERDICT.never.lengths.includes(L) && S >= VERDICT.never.spacers) return RANK.poor;
    if (error <= G.error && !unusual) return RANK.good;
    if (error <= O.error && L >= O.lengths[0] && L <= O.lengths[1] && A >= O.angles[0] && A <= O.angles[1] &&
      S >= O.spacers[0] && S <= O.spacers[1] && unusual <= O.unusual) return RANK.ok;
    return RANK.poor;
  };
}

export function classifySetup(setup, error, style, height = null) {
  const small = height != null && height <= VERDICT.small.maxHeight;
  const G = small ? { ...VERDICT.good, lengths: VERDICT.small.good } : VERDICT.good;
  const O = small ? { ...VERDICT.ok, lengths: VERDICT.small.ok } : VERDICT.ok;
  const L = setup.stem_length, A = setup.stem_angle, S = setup.spacers_mm;
  const relaxed = VERDICT.relaxed[style] || [];
  const unusual = [];
  if (L > G.lengths[1]) unusual.push(`a long ${L} mm stem`);
  if (L < G.lengths[0]) unusual.push(`a short ${L} mm stem`);
  if ((A < G.angles[0] || A > G.angles[1]) && !relaxed.includes(A)) {
    unusual.push(A > 0 ? `a +${A} deg (steeply rising) stem` : `a ${A} deg (steeply dropped) stem`);
  }
  if (S > G.spacers[1]) unusual.push(`${S} mm of spacers`);
  if (S < G.spacers[0]) unusual.push('no spacers (slammed, no room to go lower)');
  if (VERDICT.never.lengths.includes(L) && S >= VERDICT.never.spacers) return { verdict: 'poor', unusual };
  let verdict = 'poor';
  if (error <= G.error && !unusual.length) verdict = 'good';
  else if (error <= O.error && L >= O.lengths[0] && L <= O.lengths[1] && A >= O.angles[0] && A <= O.angles[1] &&
    S >= O.spacers[0] && S <= O.spacers[1] && unusual.length <= O.unusual) verdict = 'ok';
  return { verdict, unusual };
}

/**
 * Where on the stack/reach map a frame must sit to be a good fit (the same rule as solveCockpit's 'good'): the
 * convex hull of target - hoods offset over every good stem/angle/spacer (and bar) choice, grown by the good error.
 * @param {object} target fitTargets() result
 * @param {number} hta head tube angle the zone is drawn for (frames' own angles shift it a few mm)
 * @returns {Array<[reach, stack]>} polygon
 */
export function fitZone(target, hta = 72) {
  const small = target.body?.height != null && target.body.height <= VERDICT.small.maxHeight;
  const G = small ? { ...VERDICT.good, lengths: VERDICT.small.good } : VERDICT.good;
  const relaxed = VERDICT.relaxed[target.style] || [];
  const pts = [];
  const row = { reach: 0, stack: 0, head_tube_angle: hta };
  for (const bar of barReachesFor(target)) {
    for (const L of STEM_GRID.lengths) {
      if (L < G.lengths[0] || L > G.lengths[1]) continue;
      for (const A of STEM_GRID.angles) {
        if ((A < G.angles[0] || A > G.angles[1]) && !relaxed.includes(A)) continue;
        for (const S of STEM_GRID.spacers) {
          if (S < G.spacers[0] || S > G.spacers[1]) continue;
          const c = cockpit(row, { stem_length: L, stem_angle: A, spacers_mm: S, bar_reach: bar });
          for (let a = 0; a < 360; a += 30) {
            pts.push([target.hoods[0] - c.hoods[0] + G.error * Math.cos(rad(a)), target.hoods[1] - c.hoods[1] + G.error * Math.sin(rad(a))]);
          }
        }
      }
    }
  }
  return hull(pts);
}
function hull(p) {  // Andrew's monotone chain
  p = [...p].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const q of p) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (const q of p.reverse()) { while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}

// ---------- rider pose ----------

// Upper body: shoulder on a circle (torso length) around the hip, arms to the grip with the style's elbow bend.
// If that would take the back below the rider's flexibility floor, the back stops there and the arms straighten.
function upperBody(hip, grip, gripZ, b, st) {
  const seg = b.seg;
  const flex = FLEXIBILITY[b.flexibility];
  const floor = st.back[0] + flex.floor + flex.back;
  const ceiling = 85;
  const dz = seg.shoulderZ - gripZ;
  const d2pref = Math.sqrt(Math.max(1, seg.upperArm ** 2 + seg.forearm ** 2 -
    2 * seg.upperArm * seg.forearm * Math.cos(rad(st.elbow)) - dz * dz));
  const lineAngle = heading(sub(grip, hip));
  const s = circles(hip, seg.hipShoulder, grip, d2pref, 1);
  let back;
  if (s) back = clamp(heading(sub(s, hip)), floor, ceiling);
  else if (dist(hip, grip) > seg.hipShoulder + d2pref) back = clamp(lineAngle, floor, ceiling);  // too far: lean toward the bars
  else back = ceiling;  // too close (unusual)
  const shoulder = add(hip, polar(seg.hipShoulder, back));
  const d2 = dist(shoulder, grip);
  const reach2 = Math.sqrt(Math.max(1, (seg.upperArm + seg.forearm) ** 2 - dz * dz));
  const k = Math.min(d2, reach2) / Math.sqrt(Math.min(d2, reach2) ** 2 + dz * dz);  // side-view foreshortening
  const arm = twoLink(shoulder, grip, seg.upperArm * k, seg.forearm * k, -1);
  const d3 = Math.hypot(Math.min(d2, reach2), dz);
  const elbowAngle = deg(Math.acos(clamp((seg.upperArm ** 2 + seg.forearm ** 2 - d3 * d3) / (2 * seg.upperArm * seg.forearm), -1, 1)));
  const wrist = sub(arm.end, mul(unit(sub(arm.end, arm.joint)), seg.wristToGrip * k));
  const head = add(shoulder, polar(seg.head, Math.min(back + 35, 90)));
  return {
    shoulder, elbow: arm.joint, grip: arm.end, wrist, head, back, elbowAngle,
    shoulderAngle: angleAt(hip, shoulder, arm.end), armGap: Math.max(0, d2 - reach2),
  };
}

function setupPoints(frameRow, b, setup) {
  const st = styleOf(setup.style || 'endurance');
  let saddle;
  if (Array.isArray(setup.saddle)) saddle = setup.saddle;
  else if (setup.saddleHeight != null) saddle = saddlePoint(frameRow, setup.saddleHeight, setup.setback ?? null).point;
  else saddle = fitTargets(b, setup.style || 'endurance').saddle;  // the rider's own target saddle position
  const crank = setup.crank ?? crankFor(b.inseam);
  const parts = { ...PARTS, ...(setup.parts || {}) };
  const ck = cockpit(frameRow, parts);
  const hands = setup.hands === 'drops' ? 'drops' : 'hoods';
  const grip = setup.grip || (hands === 'drops' ? ck.drops : ck.hoods);
  return { st, saddle, crank, ck, grip, gripZ: parts.bar_width / 2, hip: hipFrom(saddle, b.seg) };
}

/**
 * Rider joints on the bike by inverse kinematics (side view + lateral z), for one crank angle.
 * @param {object} frameRow geometry row
 * @param {object} body see completeBody
 * @param {object} [setup] {style, saddleHeight + setback (null = on the seat tube line) | saddle: [x,y] (default:
 *   fitTargets' saddle), crank, parts (cockpit parts), hands: 'hoods'|'drops', grip: [x,y] overrides the hand point}.
 *   For animation, pass `saddle` explicitly (the default runs fitTargets each call).
 * @param {number} [crankAngle=90] drive-side crank angle, 0 = top
 * @returns {object} {joints: {saddle, hip, knee, ankle, heel, toe, pedal, shoulder, elbow, wrist, grip, head},
 *   far: {knee, ankle, heel, toe, pedal} (other leg), z: lateral offsets (+ right side; mirror for the left),
 *   angles: {knee, hip, back, shoulder, elbow, foot}, gaps: {leg, arm} (mm a limb can't reach, 0 = fine),
 *   seg (segment lengths), cockpit}
 */
export function riderPose(frameRow, body, setup = {}, crankAngle = 90) {
  const b = completeBody(body);
  const seg = withCleat(b.seg, setup);
  const s = setupPoints(frameRow, b, setup);
  const near = leg(s.hip, s.crank, crankAngle, seg);
  const far = leg(s.hip, s.crank, crankAngle + 180, seg);
  const ub = upperBody(s.hip, s.grip, s.gripZ, b, s.st);
  const footZ = MODEL.stanceWidth + (setup.cleat?.stance || 0);
  return {
    joints: {
      saddle: s.saddle, hip: s.hip, knee: near.knee, ankle: near.ankle, heel: near.heel, toe: near.toe, pedal: near.pedal, ball: near.ball,
      shoulder: ub.shoulder, elbow: ub.elbow, wrist: ub.wrist, grip: ub.grip, head: ub.head,
    },
    far: { knee: far.knee, ankle: far.ankle, heel: far.heel, toe: far.toe, pedal: far.pedal, ball: far.ball },
    z: {
      hip: seg.hipZ, knee: (seg.hipZ + footZ) / 2, ankle: footZ, heel: footZ, toe: footZ, pedal: footZ,
      shoulder: seg.shoulderZ, elbow: (seg.shoulderZ + s.gripZ) / 2 + 20, wrist: s.gripZ, grip: s.gripZ, head: 0,
    },
    angles: {
      knee: near.kneeAngle, hip: angleAt(ub.shoulder, s.hip, near.knee), back: ub.back,
      shoulder: ub.shoulderAngle, elbow: ub.elbowAngle, foot: near.footAngle,
    },
    gaps: { leg: near.gap, arm: ub.armGap },
    crankAngle, crank: s.crank, seg, cockpit: s.ck,
  };
}

/**
 * Joint angles over a whole pedal stroke for a setup: what strain() scores.
 * @returns {object} {kneeExtension (max interior knee angle, ~BDC), kneeExtensionAt (crank deg),
 *   kneeFlexionTop (min interior, ~TDC), hipClosed (min shoulder-hip-knee), back, shoulder, elbow,
 *   kneeOverPedal (knee joint x minus spindle x, crank forward), handDrop (saddle point to grip, + = lower),
 *   legGap, armGap, style, flexibility}
 */
export function fitAngles(frameRow, body, setup = {}) {
  const b = completeBody(body);
  const s = setupPoints(frameRow, b, setup);
  const ub = upperBody(s.hip, s.grip, s.gripZ, b, s.st);
  const seg = withCleat(b.seg, setup);
  const st = stroke(s.hip, s.crank, seg, ub.shoulder);
  const fwd = leg(s.hip, s.crank, 90, seg);
  return {
    kneeExtension: st.kneeExtension, kneeExtensionAt: st.kneeExtensionAt,
    kneeFlexionTop: st.kneeFlexionTop, kneeFlexionAt: st.kneeFlexionAt, hipClosed: st.hipClosed,
    back: ub.back, shoulder: ub.shoulderAngle, elbow: ub.elbowAngle,
    kneeOverPedal: fwd.knee[0] - fwd.pedal[0], handDrop: s.saddle[1] - ub.grip[1],
    legGap: st.legGap, armGap: ub.armGap, style: setup.style || 'endurance', flexibility: b.flexibility,
  };
}

/**
 * Score joint angles against fit ranges.
 * @param {object} angles fitAngles() result
 * @param {object} [ranges=RANGES] override ranges (same shape as fit-data.js RANGES)
 * @returns {Array<{key, label, area, value, range:[lo,hi], unit, score, status:'ok'|'watch'|'strain', message, sources}>}
 *   score 0 = inside the range, rising linearly to 1 at `tol` outside. Sorted worst first.
 */
export function strain(angles, ranges = RANGES) {
  const st = styleOf(angles.style || 'endurance');
  const flex = FLEXIBILITY[angles.flexibility || 'mid'];
  const out = [];
  for (const [key, r] of Object.entries(ranges)) {
    const value = angles[key];
    if (value == null) continue;
    let range = r.range;
    if (key === 'back') range = [st.back[0] + flex.back, st.back[1] + flex.back];
    if (key === 'handDrop') range = st.handDrop;
    const off = value < range[0] ? range[0] - value : value > range[1] ? value - range[1] : 0;
    const score = clamp(off / r.tol, 0, 1);
    const u = r.unit === 'deg' ? ' deg' : ' mm';
    const message = off === 0
      ? `${Math.round(value)}${u}: inside the usual ${range[0]}-${range[1]}${u}.`
      : `${Math.round(value)}${u} (usual ${range[0]}-${range[1]}${u}). ${value < range[0] ? r.low : r.high}`;
    out.push({ key, label: r.label, area: r.area, value: round1(value), range, unit: r.unit, score,
      status: score === 0 ? 'ok' : score < 0.5 ? 'watch' : 'strain', message, sources: r.sources });
  }
  if (angles.legGap > 1) {
    out.push({ key: 'legReach', label: 'Leg reach', area: 'knee', value: round1(angles.legGap), range: [0, 0], unit: 'mm',
      score: 1, status: 'strain', sources: ['bini'],
      message: `The foot can't stay on the pedal at the bottom (${Math.round(angles.legGap)} mm short): saddle far too high.` });
  }
  if (angles.armGap > 1) {
    out.push({ key: 'armReach', label: 'Arm reach', area: 'hands', value: round1(angles.armGap), range: [0, 0], unit: 'mm',
      score: 1, status: 'strain', sources: ['fitter'],
      message: `Hands can't reach the bars at this back angle (${Math.round(angles.armGap)} mm short): reach overload on lower back, shoulders and hands.` });
  }
  return out.sort((a, b) => b.score - a.score);
}

// ---------- frame recommendations ----------

/**
 * Toe overlap with the crank forward: how far the shoe tip reaches past the back of the front tire in side view
 * (it can touch only with the bars turned, at walking speed).
 * @param {number} [radius] front tire outer radius (mm); default: the frame chart's wheel (framePoints)
 * @returns {{overlap:number, risk:boolean}} overlap mm (+ = they overlap)
 */
export function toeOverlap(frameRow, body, crank, radius = null) {
  const b = completeBody(body);
  const P = framePoints(frameRow);
  const f = foot(pedalAt(crank ?? crankFor(b.inseam), 90), 90, b.seg);
  const dy = f.toe[1] - P.frontAxle[1];
  const R = radius ?? P.wheelR;
  const tireX = P.frontAxle[0] - Math.sqrt(Math.max(0, R ** 2 - dy * dy));
  const overlap = f.toe[0] - tireX;
  return { overlap, risk: overlap > 0 };
}

const RANK = { good: 0, ok: 1, poor: 2 };

/**
 * Rank every model and size for a rider.
 * @param {Array} models geometry.json models ({id, brand, model, sizes, geometry})
 * @param {object} body see completeBody
 * @param {string} style riding style
 * @param {object} [opts] {constraints} passed to solveCockpit
 * @returns {{target, ranked: Array, best: Array}} ranked: every size, best first; best: the best size of each
 *   model, best first. Entry: {modelId, brand, model, category, sizeIndex, size, verdict, score (lower = better),
 *   error, dx, dy, setup, hoods, saddle: {postOffset, fits, note}, standoverClearance, toeOverlap, reasons}.
 */
export function recommend(models, body, style = 'endurance', opts = {}) {
  const target = fitTargets(body, style);
  const b = target.body;
  const ranked = [];
  for (const m of models) {
    m.sizes.forEach((size, i) => {
      const row = rowFor(m, i);
      const sol = solveCockpit(row, target, opts.constraints);
      const saddle = saddlePoint(row, target.saddleHeight, target.setback);
      const reasons = [...sol.reasons];
      let verdict = sol.verdict;
      let extra = 0;  // mm-equivalents added to the within-verdict ranking
      const beyond = Math.max(0, saddle.postOffset - SADDLE_ADJUST.back, SADDLE_ADJUST.forward - saddle.postOffset);
      if (beyond > 0) {
        extra += beyond;
        reasons.push(saddle.note);
        if (verdict === 'good') verdict = 'ok';
      }
      let standoverClearance = null;
      if (row.standover != null) {
        standoverClearance = b.inseam - row.standover;
        if (standoverClearance < STANDOVER.min) {
          extra += 50 + 2 * -standoverClearance;
          verdict = 'poor';
          reasons.push(`Standover ${row.standover} mm is ${Math.round(-standoverClearance)} mm above your inseam.`);
        } else if (standoverClearance < STANDOVER.comfortable) {
          extra += 0.5 * (STANDOVER.comfortable - standoverClearance);
          reasons.push(`Only ${Math.round(standoverClearance)} mm of standover clearance.`);
        }
      }
      const toe = toeOverlap(row, b, target.crank);
      if (toe.risk) {
        extra += 0.1 * toe.overlap;
        reasons.push(`About ${Math.round(toe.overlap)} mm of toe overlap with the front tire when turning slowly.`);
      }
      // Sort: verdict, then frames of the style's categories, then (good/ok) the setup nearest to the neutral
      // 105 mm -6 deg stem on 15 mm of spacers, or (poor) the smallest error; error breaks ties.
      const categoryMatch = !m.category || (STYLE_CATEGORIES[style] || []).includes(m.category);
      const within = (verdict === 'poor' ? sol.error : sol.neutral) + extra;
      const score = 10000 * RANK[verdict] + (categoryMatch ? 0 : 5000) + Math.min(within, 4999) + 0.001 * sol.error;
      ranked.push({
        modelId: m.id, brand: m.brand, model: m.model, category: m.category, sizeIndex: i, size,
        verdict, score, categoryMatch, neutral: sol.neutral, error: sol.error, dx: sol.dx, dy: sol.dy, setup: sol.setup, hoods: sol.cockpit.hoods,
        saddle: { postOffset: saddle.postOffset, fits: saddle.fits, note: saddle.note },
        standoverClearance, toeOverlap: toe.overlap, reasons,
      });
    });
  }
  ranked.sort((a, c) => a.score - c.score);
  const seen = new Set();
  const best = ranked.filter((r) => !seen.has(r.modelId) && seen.add(r.modelId));
  return { target, ranked, best };
}

/**
 * Everything for one frame size in one call: targets, best stem/spacers, saddle position, setup, joint angles, strain.
 * @param {object} frameRow geometry row
 * @param {object} body see completeBody
 * @param {string} [style='endurance']
 * @param {object} [parts] fixed cockpit parts; give stem_length/stem_angle/spacers_mm to skip the solver
 * @returns {{targets, solution, saddle, setup, angles, strain, notMedical}} setup can be passed to riderPose().
 */
export function fitBike(frameRow, body, style = 'endurance', parts = null) {
  const targets = fitTargets(body, style);
  const fixed = parts && parts.stem_length != null && parts.stem_angle != null && parts.spacers_mm != null;
  const solution = fixed
    ? { ...solveCockpit(frameRow, targets, { lengths: [parts.stem_length], angles: [parts.stem_angle], spacers: [parts.spacers_mm], parts }) }
    : solveCockpit(frameRow, targets, { parts: parts || {} });
  const saddle = saddlePoint(frameRow, targets.saddleHeight, targets.setback);
  const setup = { style, saddle: saddle.point, crank: targets.crank, parts: { ...(parts || {}), ...solution.setup } };
  const angles = fitAngles(frameRow, targets.body, setup);
  return { targets, solution, saddle, setup, angles, strain: strain(angles), notMedical: NOT_MEDICAL };
}
