// Numbers behind static/fit.js: body proportions, riding-style targets, joint-angle ranges, part defaults,
// and where each number comes from. Lengths mm, angles degrees. FIT.md explains how they are used.
// These are starting points that bike fitters use, not medical limits: see NOT_MEDICAL.

export const NOT_MEDICAL =
  'This is a geometry estimate from average body proportions and common bike-fit rules of thumb, ' +
  'not medical advice and not a substitute for a professional bike fit. If something hurts, ' +
  'stop and see a fitter or a clinician.';

// Source keys used below; FIT.md lists the same references.
export const SOURCES = {
  winter: 'Winter DA (2009) Biomechanics and Motor Control of Human Movement, 4th ed., Wiley, fig. 4.1: ' +
    'segment lengths as fractions of height, after Drillis R, Contini R (1966) Body segment parameters, ' +
    'Report 1166-03, New York University.',
  ansur: 'Gordon CC et al. (2014) 2012 Anthropometric Survey of U.S. Army Personnel (ANSUR II), ' +
    'NATICK/TR-15/007: crotch height is about 0.47-0.48 of stature in both sexes.',
  lemond: 'LeMond G, Gordis K (1987) Greg LeMond\'s Complete Book of Bicycling (Perigee; book, not opened): saddle height = 0.883 x inseam, ' +
    'BB center to saddle top along the seat tube.',
  hamley: 'Hamley EJ, Thomas V (1967) Physiological and postural factors in the calibration of the bicycle ' +
    'ergometer. J Physiol 191:55P-57P: 109% of inseam, pedal spindle (crank in line with the seat tube) to saddle top.',
  holmes: 'Holmes JC, Pruitt AL, Whalen NJ (1994) Lower extremity overuse in bicycling. Clin Sports Med 13(1):187-205: ' +
    'knee flexion 25-35 deg at bottom dead center (static goniometer, published). Full text not opened by the fact-check; ' +
    'secondary sources agree on 25-35, some split it as 25-30 preferred.',
  ferrer: 'Ferrer-Roca V et al. (2012) Influence of saddle height on lower limb kinematics in well-trained cyclists: ' +
    'static vs. dynamic evaluation in bike fitting. J Strength Cond Res 26(11):3025-3029, doi 10.1519/JSC.0b013e318245c09d: authors Ferrer-Roca, Roig, Galilea, Garcia-Lopez. ' +
    'Targets 30-40 deg knee flexion measured DYNAMICALLY (2D video); static anthropometric methods (106-109% of inseam) ' +
    'missed that window in many riders. Dynamic angles read a more extended knee (less flexion) than static goniometer angles.',
  bini: 'Bini R, Hume P, Croft J (2011) Effects of bicycle saddle height on knee injury risk and cycling performance. ' +
    'Sports Med 41(6):463-476 (narrative review, 62 refs; it reports ~25-30 deg dynamic knee flexion as the reference range): too low loads the front of the knee, too high the back of the knee.',
  silberman: 'Silberman MR, Webner D, Collina S, Shiple BJ (2005) Road bicycle fit. Clin J Sport Med 15(4):271-276, ' +
    'doi 10.1097/01.jsm.0000171255.70156.da: clinical review; secondary sources cite it for static knee flexion 25-30 deg at BDC, ' +
    'KOPS and ~45 deg torso on the hoods as fitter practice (expert recommendation, not trial data). Elbow/shoulder numbers not confirmed in it.',
  burt: 'Burt P (2014) Bike Fit: Optimise Your Bike Position for High Performance and Injury Avoidance. Bloomsbury (book exists; not opened):  fitter ranges for back angle by riding style, saddle setback, ' +
    'crank length; KOPS is a reference, not a rule.',
  martin: 'Martin JC, Spirduso WW (2001) Determinants of maximal cycling power: crank length, pedaling rate and ' +
    'pedal speed. Eur J Appl Physiol 84:413-418: 16 trained cyclists, cranks 120-220 mm: peak power varied <4%, 145 and 170 mm slightly best; optimal about 20% of leg length; 170 mm should not cost much power.',
  fitter: 'RULE OF THUMB: common bike-fitter guideline ranges (Retul / Body Geometry style); not checked against a ' +
    'specific publication, consensus practice rather than controlled studies.',
  model: 'Assumption of this model (see FIT.md), chosen to match typical riders; no single published source.',
};

// Body proportions as fractions of standing height H (Winter 2009 / Drillis & Contini 1966),
// used when a measurement is missing.
export const ANTHRO = {
  inseam: 0.47,          // cycling ("book") inseam / height; ANSUR II crotch height 0.47-0.48 (source: ansur)
  hip: 0.530,            // greater trochanter height
  knee: 0.285,           // knee joint height
  ankle: 0.039,          // ankle (lateral malleolus) height
  shoulder: 0.818,       // shoulder height (about the sternal notch)
  shoulderWidth: 0.259,  // biacromial breadth
  hipWidth: 0.191,       // bitrochanteric breadth
  upperArm: 0.186,       // shoulder joint to elbow
  forearm: 0.146,        // elbow to wrist
  hand: 0.108,           // wrist to fingertip
  footLength: 0.152,
  headCenter: 0.12,      // shoulder joint to the middle of the head (chin 0.870, top 1.0)
  // Derived: thigh 0.530-0.285 = 0.245, shank 0.285-0.039 = 0.246.
};

// Model assumptions (source: model). See FIT.md for the reasoning behind each.
export const MODEL = {
  gripFromWrist: 0.4,      // grip center (middle of a closed fist) is 0.4 hand lengths past the wrist
  hipAboveSaddle: 0.042,   // hip joint center above the saddle-height point, x H (sit bones to hip joint, ~75 mm)
  hipBehindSaddle: 0.017,  // ... and behind it, x H (~30 mm)
  hipAboveCrotch: 0.06,    // standing: hip joint (0.530 H) above crotch (0.47 H); torso input is sternal notch - inseam
  ballToAnkle: 0.5,        // ankle joint is this x foot length behind the ball of the foot (pedal spindle)
  ankleAboveSpindle: 18,   // pedal + sole stack added to the ankle height (mm)
  toeAhead: 0.28,          // shoe tip ahead of the spindle, x foot length, plus shoeToe mm
  shoeToe: 15,
  footAngleMean: 15,       // foot (sole) toe-down angle from horizontal: mean ...
  footAngleSwing: 5,       // ... + swing x -cos(crank angle): 10 deg at the top, 20 deg at the bottom
  saddleNoseAhead: 150,    // saddle nose this far ahead of the saddle-height point (typical 270 mm road saddle)
  hipJointSpacing: 0.1,    // hip joint centers apart, x H (lateral, for the 3D pose)
  stanceWidth: 125,        // foot center from the bike's center plane (Q-factor/2 + pedal), mm
};

// Riding styles. back: hip-shoulder line (joint centers) from horizontal on the hoods. Fitters quote ~40-45 race,
// ~50-55 endurance; in this model every degree moves the hoods ~13 mm, and 50+ already puts the hoods level with
// the saddle, so the targets sit at the low end of those ranges (see FIT.md); shoulder: angle between the torso
// (shoulder->hip) and the arm line (shoulder->grip); elbow: interior elbow angle; kneeOverPedal: knee joint
// center relative to the pedal spindle with the crank forward (negative = behind; KOPS by the front of the knee
// is about -40 mm by the joint center); handDrop: saddle-height point to hood grip, positive = hoods lower.
export const STYLES = {
  race:      { label: 'Race',      back: [37, 47], backTarget: 44, shoulder: 90, elbow: 158, kneeOverPedal: -30, handDrop: [40, 110] },
  endurance: { label: 'Endurance', back: [42, 52], backTarget: 47, shoulder: 87, elbow: 160, kneeOverPedal: -40, handDrop: [0, 60] },
  gravel:    { label: 'Gravel',    back: [43, 53], backTarget: 48, shoulder: 87, elbow: 160, kneeOverPedal: -45, handDrop: [-20, 50] },
  comfort:   { label: 'Comfort',   back: [47, 58], backTarget: 49, shoulder: 88, elbow: 162, kneeOverPedal: -50, handDrop: [-60, 20] },
};

// Flexibility shifts the back angle (deg added): stiff hamstrings/lower back sit more upright. The target shoulder
// angle shifts the other way by half as much, so a stiffer rider gets a higher, slightly closer bar, not a farther one.
// floor: the lowest back angle that rider holds before straightening the arms instead (relative to style low end).
export const FLEXIBILITY = {
  low: { back: 3, floor: -4 },
  mid: { back: 0, floor: -8 },
  high: { back: -4, floor: -12 },
};

// Joint-angle ranges for strain(). [lo, hi] is "fine"; the score grows linearly to 1 at tol degrees (or mm)
// outside. low/high are messages when below/above. Back-angle and hand-drop ranges come from STYLES.
export const RANGES = {
  kneeExtension: {
    label: 'Knee at the bottom of the stroke', area: 'knee', range: [140, 150], tol: 10, unit: 'deg',
    note: 'interior angle; 140-150 = 30-40 deg flexion. Published: Ferrer-Roca 2012 (dynamic) 30-40; Holmes 1994 static 25-35; a static goniometer reads ~5 deg more flexion than dynamic video', sources: ['ferrer', 'holmes', 'bini'],
    low: 'Knee stays quite bent at the bottom: saddle may be low. More load on the front of the knee (patellofemoral).',
    high: 'Leg nearly straight at the bottom: saddle may be high. Hips rock, back of the knee and hamstrings strain.',
  },
  kneeFlexionTop: {
    label: 'Knee at the top of the stroke', area: 'knee', range: [65, 80], tol: 10, unit: 'deg',
    note: 'RULE OF THUMB, no primary source found; about 100-115 deg of flexion', sources: ['bini', 'fitter'],
    low: 'Deep knee bend at the top: saddle low or cranks long. Front of the knee works hard.',
    high: 'Knee opens a lot at the top: usually only with a very high saddle.',
  },
  hipClosed: {
    label: 'Hip angle at the top of the stroke', area: 'hip', range: [45, 75], tol: 10, unit: 'deg',
    note: 'RULE OF THUMB (fitter practice), no primary source found; shoulder-hip-knee, smallest over the stroke', sources: ['fitter', 'burt'],
    low: 'Hip closes tightly at the top: knees push out, lower back rounds, breathing feels cramped. ' +
      'Higher bars, a shorter crank or a more upright style open it.',
    high: 'Very open hip: upright and comfortable but less powerful and more wind.',
  },
  back: {
    label: 'Back angle', area: 'lower back', range: null, tol: 10, unit: 'deg',
    note: 'RULE OF THUMB (fitter ranges, Burt/Silberman describe ~45 deg road); hip-shoulder line from horizontal; range depends on style and flexibility', sources: ['burt', 'fitter'],
    low: 'Lower than this style usually rides: asks a lot of hamstring and lower-back flexibility, more neck extension to see ahead.',
    high: 'More upright than this style usually rides: more weight on the saddle, more wind.',
  },
  shoulder: {
    label: 'Shoulder angle', area: 'shoulders', range: [75, 95], tol: 12, unit: 'deg',
    note: 'RULE OF THUMB, not found in a primary source; torso line to the arm line (shoulder to hands)', sources: ['silberman', 'fitter'],
    low: 'Arms tucked back toward the body: the cockpit is short or high for this torso.',
    high: 'Reaching forward: shoulders, neck and upper back hold you up.',
  },
  elbow: {
    label: 'Elbow angle', area: 'elbows', range: [150, 165], tol: 12, unit: 'deg',
    note: 'RULE OF THUMB, not found in a primary source; interior; slightly bent absorbs road buzz', sources: ['silberman', 'fitter'],
    low: 'Elbows bent a lot: bars close; cramped, weight on the triceps.',
    high: 'Elbows locked or nearly straight: reach is long; road shock goes into hands, shoulders and neck.',
  },
  handDrop: {
    label: 'Saddle to hoods drop', area: 'hands', range: null, tol: 40, unit: 'mm',
    note: 'vertical, saddle-height point to the hood grip; range depends on style', sources: ['burt', 'fitter'],
    low: 'Hoods higher than this style usually rides: upright, less weight on hands.',
    high: 'Hoods low for this style: more weight on hands and wrists, lower back works harder.',
  },
  kneeOverPedal: {
    label: 'Knee over pedal (crank forward)', area: 'knee', range: [-60, -15], tol: 30, unit: 'mm',
    note: 'knee joint center relative to the pedal spindle; KOPS is a fitter convention (Silberman/Burt treat it as a starting point, not validated)', sources: ['silberman', 'burt'],
    low: 'Knee well behind the pedal: saddle far back; the hamstrings and glutes take more of the load.',
    high: 'Knee ahead of the pedal: saddle far forward; more load on the front of the knee and on the hands.',
  },
};

// Default cockpit parts (mm, degrees). stem_stack: height of the stem's steerer clamp;
// hood_ahead/hood_up: hood grip point from the bar's forward-most bend; drops_back: drop grip behind it.
export const PARTS = {
  spacers_mm: 20, stem_length: 100, stem_angle: -6, stem_stack: 40, headset_cap_mm: 10,
  bar_reach: 80, bar_drop: 125, bar_width: 420, hood_ahead: 25, hood_up: 25, drops_back: 35,
  steerer: null,  // uncut steerer length above the head tube, if known (caps the spacer stack)
};

// Search grid for solveCockpit and the penalties (mm-equivalents) it adds for unusual parts.
export const STEM_GRID = {
  lengths: [70, 80, 90, 100, 110, 120, 130, 140],
  angles: [-17, -6, 6, 17],
  spacers: [0, 5, 10, 15, 20, 25, 30, 35, 40],
  // Within one verdict the solver minimises hood error + neutralPenalty x distance from VERDICT.neutral
  // (stem mm + spacer mm + degMM x stem degrees), so equal fits prefer the setup a shop would start from.
  neutralPenalty: 0.05,
};

// Saddle fore-aft: what a seatpost + rails can do relative to a zero-offset post with centered rails.
// Positive = saddle further back. Rails give about +-20 mm, setback posts 0-25 mm.
export const SADDLE_ADJUST = { forward: -20, back: 45 };

// Crank length by inseam (common industry table; manufacturers spec 165 on XS to 175 on XL).
// Shorter cranks open the hip at the top of the stroke at little cost in power (source: martin).
export const CRANKS = [
  { below: 720, crank: 160 }, { below: 750, crank: 165 }, { below: 800, crank: 167.5 }, { below: 850, crank: 170 },
  { below: 900, crank: 172.5 }, { below: Infinity, crank: 175 },
];

// Fit verdicts for solveCockpit (and the map's "fits" zone, which uses the same good rule).
//   good: hoods within good.error mm of the target with a stem of good.lengths, angle within good.angles, and
//         good.spacers of spacers (room to go both up and down). Styles in `relaxed` also count a +17 deg stem as normal.
//   ok:   within ok.error mm with ok.lengths, any angle in the grid (+-17), ok.spacers, and at most ok.unusual part
//         outside the good ranges. A 70 or 140 mm stem (outside ok.lengths) is never ok.
//   poor: everything else.
// The solver picks the best setup within the best verdict it can reach, nearest to `neutral` (a 105 mm -6 deg stem
// on 15 mm of spacers, the setup a shop would start from). Tuned so a 178/84 cm race rider has about one or two
// good sizes per model (frame stack about 545-590 mm).
export const VERDICT = {
  good: { error: 8, lengths: [90, 120], angles: [-6, 6], spacers: [5, 25] },
  ok: { error: 15, lengths: [80, 130], angles: [-17, 17], spacers: [0, 35], unusual: 1 },
  relaxed: { comfort: [17], gravel: [17] },
  neutral: { stem_length: 105, stem_angle: -6, spacers_mm: 15 },
  // Small riders (up to maxHeight): small frames ship with 70-80 mm stems, so the stem ranges start at 70.
  small: { maxHeight: 1680, good: [70, 120], ok: [70, 130] },
  // Always poor, whatever the error: an extreme stem (these lengths) on a tall spacer stack (>= spacers mm).
  never: { lengths: [70, 140], spacers: 30 },
  degMM: 1.8,  // one degree of stem angle moves the bar about this much (105 mm stem); for "distance from neutral"
};
// Short-reach bars (70 mm instead of 80) are common on small frames; the solver may pick one for riders up to
// `maxHeight` (they count as normal parts). A bar chosen in the Parts tab always wins.
export const SHORT_BAR = { reach: 70, maxHeight: 1680, penalty: 1 };
// Which frame categories suit a riding style; others rank after them (same verdict).
export const STYLE_CATEGORIES = {
  race: ['race', 'aero'], endurance: ['endurance', 'allroad'], gravel: ['gravel', 'allroad'],
  comfort: ['endurance', 'allroad', 'gravel'],
};
// Standover clearance (inseam minus standover), mm.
export const STANDOVER = { min: 0, comfortable: 20 };
