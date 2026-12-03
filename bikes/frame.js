// Frame math: turns a geometry row into 2D side-view points (mm). x forward, y up, BB at (0, 0).
// In 3D the app adds z = lateral, + = the rider's right (drive side); see the header of ui/bike.js.
// The 3D model in app.js is built from these points; tests/test_frame.py checks the same math.
const rad = (d) => (d * Math.PI) / 180;

export function framePoints(g) {
  const hta = rad(g.head_tube_angle), sta = rad(g.seat_tube_angle);
  const down = [Math.cos(hta), -Math.sin(hta)];      // along the steering axis, downward
  const fwd = [Math.sin(hta), Math.cos(hta)];        // perpendicular to it, forward
  const htTop = [g.reach, g.stack];
  const htBot = [htTop[0] + down[0] * g.head_tube, htTop[1] + down[1] * g.head_tube];
  const axleY = g.bb_drop;                           // axles sit bb_drop above the BB
  const rearAxle = [-Math.sqrt(g.chainstay ** 2 - axleY ** 2), axleY];
  const t = (g.stack - axleY + g.fork_rake * fwd[1]) / Math.sin(hta);
  const frontAxle = [htTop[0] + down[0] * t + g.fork_rake * fwd[0], axleY];
  const stTop = [-Math.cos(sta) * g.seat_tube, Math.sin(sta) * g.seat_tube];
  const wheelR = g.bb_height + g.bb_drop;
  return {
    bb: [0, 0], htTop, htBot, rearAxle, frontAxle, stTop, wheelR, steerDown: down,
    crown: [htBot[0] + down[0] * 12, htBot[1] + down[1] * 12],
    wheelbase: frontAxle[0] - rearAxle[0],
    frontCenter: Math.hypot(frontAxle[0], frontAxle[1]),
    groundY: -g.bb_height,
  };
}

export function rowFor(model, i) {
  const row = {};
  for (const [k, v] of Object.entries(model.geometry)) row[k] = v[i];
  return row;
}

// Blend two geometry rows (for the smooth size-to-size and model-to-model animation).
// Fields missing on either side (e.g. standover) take the target's value.
export function lerpRow(a, b, f) {
  const row = {};
  for (const k of Object.keys(b)) {
    row[k] = typeof a[k] === 'number' && typeof b[k] === 'number' ? a[k] + (b[k] - a[k]) * f : b[k];
  }
  return row;
}
