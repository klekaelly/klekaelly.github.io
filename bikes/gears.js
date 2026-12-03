// Gearing and wheel math. Pure functions, no DOM, no three.js. Lengths in mm unless named otherwise.
//   wheel:  tireHeight, wheelRadius, wheelCircumference, bbHeightFor, trailFor, toeOverlap
//   gears:  ratio, gearInches, development, speedAt, gearTable, cogSteps, rangePct, duplicates, summarize, compareSetups
//   cranks: crankLengthFor (size rule from components.json, or the fit's number snapped to what the groupset offers)
const INCH = 25.4;
const KMH_PER_MPH = 1.609344;
const PITCH = 12.7;   // chain pitch, half an inch

// ---------- wheels ----------
// Mounted tire height above the bead seat. On modern rims it is close to the measured width (factor 1.0).
export const tireHeight = (width, factor = 1.0) => width * factor;
// Rolling radius (unloaded) from the rim's bead seat diameter (622 = 700c, 584 = 650b) and tire width.
export const wheelRadius = (bsd, width, factor = 1.0) => bsd / 2 + tireHeight(width, factor);
export const wheelCircumference = (bsd, width, factor = 1.0) => 2 * Math.PI * wheelRadius(bsd, width, factor);

// BB height with a different wheel: axles sit bb_drop above the BB, so the ground moves with the wheel radius.
export const bbHeightFor = (row, radius) => radius - row.bb_drop;

// Trail with a different wheel radius (same fork): (R cos(HTA) - rake) / sin(HTA).
export function trailFor(row, radius) {
  const h = (row.head_tube_angle * Math.PI) / 180;
  return (radius * Math.cos(h) - row.fork_rake) / Math.sin(h);
}

// Toe overlap in the side view, crank level and forward (3 o'clock): how far the shoe's toe reaches past the
// back of the front tire. Positive = overlap (only matters when the bar is turned at low speed).
// P is framePoints(row); toeAhead: shoe toe ahead of the pedal spindle (cleat under the ball of the foot; about 85-110 mm, grows with shoe size).
export function toeOverlap(P, radius, crank, toeAhead = 95, toeHeight = 10) {
  const [fx, fy] = P.frontAxle;
  const dy = toeHeight - fy;
  if (Math.abs(dy) > radius) return -Infinity;
  const tireBack = fx - Math.sqrt(radius * radius - dy * dy);
  return crank + toeAhead - tireBack;
}

// ---------- gears ----------
export const ratio = (ring, cog) => ring / cog;
// Gear inches: ratio x wheel diameter in inches (the old "equivalent penny-farthing wheel").
export const gearInches = (ring, cog, circumference) => ratio(ring, cog) * (circumference / Math.PI) / INCH;
// Development: meters travelled per crank revolution.
export const development = (ring, cog, circumference) => ratio(ring, cog) * circumference / 1000;
// Speed at a cadence (rpm).
export function speedAt(ring, cog, circumference, cadence = 90) {
  const kmh = development(ring, cog, circumference) * cadence * 60 / 1000;
  return { kmh, mph: kmh / KMH_PER_MPH };
}
// Sprocket pitch radius from tooth count (where the chain rollers sit).
export const pitchRadius = (teeth) => PITCH / (2 * Math.sin(Math.PI / teeth));

// One row per chainring x cog, ordered ring by ring (largest ring first) then cog by cog (smallest cog first).
// Cross-chained combinations on a 2x (big ring + 2 biggest cogs, small ring + 2 smallest) are flagged.
export function gearTable(rings, cogs, circumference, cadence = 90) {
  const R = [...rings].sort((a, b) => b - a), C = [...cogs].sort((a, b) => a - b);
  const rows = [];
  R.forEach((ring, ri) => C.forEach((cog, ci) => {
    const { kmh, mph } = speedAt(ring, cog, circumference, cadence);
    const cross = R.length > 1 && ((ri === 0 && ci >= C.length - 2) || (ri === R.length - 1 && ci <= 1));
    rows.push({ ring, cog, ratio: ratio(ring, cog), gearInches: gearInches(ring, cog, circumference),
                development: development(ring, cog, circumference), kmh, mph, cross });
  }));
  return rows;
}

// % jump between neighbouring cogs: [{from, to, pct}], pct = (bigger / smaller - 1) * 100.
export function cogSteps(cogs) {
  const C = [...cogs].sort((a, b) => a - b);
  return C.slice(1).map((c, i) => ({ from: C[i], to: c, pct: (c / C[i] - 1) * 100 }));
}

// Range: hardest ratio / easiest ratio, in %, e.g. 52/11 vs 36/34 -> 446%.
export function rangePct(rings, cogs) {
  return (Math.max(...rings) / Math.min(...cogs)) / (Math.min(...rings) / Math.max(...cogs)) * 100;
}

// Gears on different rings whose ratios are within tolPct of each other (redundant on a 2x).
export function duplicates(rings, cogs, tolPct = 2) {
  const out = [];
  const R = [...rings].sort((a, b) => b - a);
  for (let i = 0; i < R.length; i++) for (let j = i + 1; j < R.length; j++) {
    for (const a of cogs) for (const b of cogs) {
      const ra = R[i] / a, rb = R[j] / b;
      const diff = Math.abs(ra / rb - 1) * 100;
      if (diff <= tolPct) out.push({ a: [R[i], a], b: [R[j], b], diffPct: diff });
    }
  }
  return out;
}

// Distinct ratios after merging near-duplicates (within tolPct), easiest first. Cross-chained gears excluded if asked.
export function uniqueRatios(rings, cogs, tolPct = 2, skipCross = false) {
  const rows = gearTable(rings, cogs, 2000).filter((r) => !(skipCross && r.cross));
  const ratios = rows.map((r) => r.ratio).sort((a, b) => a - b);
  const out = [];
  for (const r of ratios) if (!out.length || (r / out[out.length - 1] - 1) * 100 > tolPct) out.push(r);
  return out;
}

// Headline numbers for one setup {rings, cogs, bsd, tire, cadence}.
export function summarize(setup) {
  const { rings, cogs, bsd = 622, tire = 28, cadence = 90 } = setup;
  const circ = wheelCircumference(bsd, tire);
  const lo = Math.min(...rings) / Math.max(...cogs), hi = Math.max(...rings) / Math.min(...cogs);
  const steps = cogSteps(cogs).map((s) => s.pct);
  return {
    circumference: circ,
    lowest: { ratio: lo, gearInches: lo * circ / Math.PI / INCH, development: lo * circ / 1000,
              ...speedAt(lo, 1, circ, cadence) },
    highest: { ratio: hi, gearInches: hi * circ / Math.PI / INCH, development: hi * circ / 1000,
               ...speedAt(hi, 1, circ, cadence) },
    rangePct: rangePct(rings, cogs),
    maxStepPct: Math.max(...steps),
    meanStepPct: steps.reduce((a, b) => a + b, 0) / steps.length,
    ringJumpPct: rings.length > 1 ? (Math.max(...rings) / Math.min(...rings) - 1) * 100 : 0,
    unique: uniqueRatios(rings, cogs, 2, true).length,
    duplicates: duplicates(rings, cogs).length,
  };
}

// Compare two setups, e.g. 52/36 + 11-34 against 48/35 + 10-33.
// Returns both summaries, how much harder/easier the top and bottom gears are (% of a), and for each gear of a
// the closest gear of b.
export function compareSetups(a, b) {
  const sa = summarize(a), sb = summarize(b);
  const pct = (x, y) => (y / x - 1) * 100;
  const tb = gearTable(b.rings, b.cogs, sb.circumference, b.cadence ?? 90);
  const closest = gearTable(a.rings, a.cogs, sa.circumference, a.cadence ?? 90).map((ga) => {
    let best = tb[0];
    for (const gb of tb) if (Math.abs(gb.development - ga.development) < Math.abs(best.development - ga.development)) best = gb;
    return { a: [ga.ring, ga.cog], b: [best.ring, best.cog], diffPct: pct(ga.development, best.development) };
  });
  return {
    a: sa, b: sb,
    lowestPct: pct(sa.lowest.development, sb.lowest.development),    // + = b's easiest gear is harder
    highestPct: pct(sa.highest.development, sb.highest.development), // + = b's top gear is bigger
    rangeDiff: sb.rangePct - sa.rangePct,
    closest,
  };
}

// ---------- cranks ----------
// rule: components.json crank_length_by_size. available: the groupset's crank_lengths.
// fitMm (optional): a length from the fit; it wins and is snapped to the nearest available length.
export function crankLengthFor(row, rule, available = [165, 170, 172.5, 175], fitMm = null) {
  const snap = (x) => available.reduce((best, c) => (Math.abs(c - x) < Math.abs(best - x) ? c : best), available[0]);
  if (fitMm != null && Number.isFinite(fitMm)) return snap(fitMm);
  const index = row.stack + 1.5 * row.reach;
  const hit = rule.rules.find((r) => r.below == null || index < r.below);
  return snap(hit.crank);
}
