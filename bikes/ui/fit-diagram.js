// Side-view sketch of one fit for the Fit tab (plain SVG, DESIGN.md drafting style):
//   fitSideView(row, fit)  the frame (orange), crank circle, seatpost + saddle at the fitted height and setback,
//                          spacers + stem + bar from the solver, the target hood point (violet ring) and where the
//                          hoods actually end up (ink dot), plus the intended torso line from hip toward the hands.
//   fitZoom(fit)           a close-up around the hood target: 8 mm ("good") and 15 mm ("ok") rings and the
//                          achieved hood point, so a few mm of error is visible.
// fit is a fitBike() result from static/fit.js. Coordinates: x forward, y up, BB at (0, 0), mm.
import { framePoints } from '../frame.js';
import { VERDICT } from '../fit-data.js';

const f1 = (v) => v.toFixed(1);

export function fitSideView(row, fit) {
  const P = framePoints(row);
  const t = fit.targets, ck = fit.solution.cockpit, sp = fit.saddle.point;
  const crank = t.crank;
  const goal = t.hoods, got = ck.hoods;
  // Region: the whole bike (both wheels, saddle, hoods and the target) with a small margin.
  const R = P.wheelR, m = 14;
  const x0 = Math.min(sp[0] - 130, P.rearAxle[0] - R) - m;
  const x1 = Math.max(goal[0], got[0], ck.bar[0] + 110, P.frontAxle[0] + R) + m;
  const y0 = Math.min(-crank, P.rearAxle[1] - R, P.frontAxle[1] - R) - m;
  const W = 360, k = W / (x1 - x0);
  const y1 = Math.max(sp[1], goal[1], got[1], ck.steererTop[1]) + 26 / k;  // 26 px for the labels above
  const H = Math.round((y1 - y0) * k);
  const X = (x) => f1((x - x0) * k), Y = (y) => f1((y1 - y) * k);
  const pt = (p) => `${X(p[0])},${Y(p[1])}`;
  const line = (a, b, cls) => `<line class="${cls}" x1="${X(a[0])}" y1="${Y(a[1])}" x2="${X(b[0])}" y2="${Y(b[1])}"/>`;

  let g = `<defs><clipPath id="fd-clip"><rect width="${W}" height="${H}"/></clipPath></defs><g clip-path="url(#fd-clip)">`;
  // ground grid: 100 mm drafting lines
  for (let x = Math.ceil(x0 / 100) * 100; x <= x1; x += 100) g += `<line class="gl" x1="${X(x)}" x2="${X(x)}" y1="0" y2="${H}"/>`;
  for (let y = Math.ceil(y0 / 100) * 100; y <= y1; y += 100) g += `<line class="gl" y1="${Y(y)}" y2="${Y(y)}" x1="0" x2="${W}"/>`;
  // wheels, crank circle
  for (const a of [P.rearAxle, P.frontAxle]) g += `<circle class="wheel" cx="${X(a[0])}" cy="${Y(a[1])}" r="${f1(P.wheelR * k)}"/>`;
  g += `<circle class="crankc" cx="${X(0)}" cy="${Y(0)}" r="${f1(crank * k)}"/>`;
  // frame
  const fr = [[P.bb, P.rearAxle], [P.bb, P.stTop], [P.stTop, P.rearAxle], [P.stTop, P.htTop], [P.bb, P.htBot],
    [P.htTop, P.htBot], [P.htBot, P.frontAxle]];
  g += fr.map(([a, b]) => line(a, b, 'fr')).join('');
  // seatpost: from the seat tube top up the seat tube line to the saddle rails, then the saddle
  const sta = (row.seat_tube_angle * Math.PI) / 180;
  const postTop = [-Math.cos(sta) * (Math.hypot(...sp) - 40), Math.sin(sta) * (Math.hypot(...sp) - 40)];
  g += line(P.stTop, postTop, 'post');
  g += `<path class="saddle" d="M${pt([sp[0] - 120, sp[1] + 2])} L${pt([sp[0] + 150, sp[1]])}"/>`;
  // cockpit: spacers + headset cap along the steering axis, stem, bar to the hoods and down into the drops
  g += line(P.htTop, ck.steererTop, 'spacer');
  g += line(ck.stemClamp, ck.bar, 'stem');
  const bend = [ck.bar[0] + ck.parts.bar_reach, ck.bar[1]];
  g += `<path class="bar" d="M${pt(ck.bar)} L${pt(bend)} C${pt([bend[0] + 45, bend[1] - 10])} ${pt([bend[0] + 30, ck.drops[1] + 15])} ${pt(ck.drops)}"/>`;
  // saddle-height point, and a dotted line from it to the target: the saddle-to-hands reach and drop
  g += `<line class="aim" x1="${X(sp[0])}" y1="${Y(sp[1])}" x2="${X(goal[0])}" y2="${Y(goal[1])}"/>`;
  g += `<circle class="sp" cx="${X(sp[0])}" cy="${Y(sp[1])}" r="3.5"/>`;
  // target ring and achieved hoods
  g += `<circle class="goal" cx="${X(goal[0])}" cy="${Y(goal[1])}" r="7"/>`;
  g += `<circle class="got" cx="${X(got[0])}" cy="${Y(got[1])}" r="3.6"/>`;
  g += '</g>';
  // labels: saddle (left of it), target (above right)
  g += `<text class="lbl" x="${X(sp[0] - 120)}" y="${f1(+Y(sp[1]) - 9)}">Saddle</text>`;
  g += `<text class="lbl" x="${f1(+X(goal[0]) + 10)}" y="${f1(+Y(goal[1]) - 9)}">Hoods</text>`;
  return { svg: g, w: W, h: H };
}

export function fitZoom(fit, size = 132) {
  const goal = fit.targets.hoods, got = fit.solution.cockpit.hoods;
  const dx = got[0] - goal[0], dy = got[1] - goal[1], err = Math.hypot(dx, dy);
  const R = Math.min(80, Math.max(32, Math.ceil((err + 8) / 10) * 10));  // half-width shown, mm
  const k = size / (2 * R), c = size / 2;
  const X = (v) => f1(c + v * k), Y = (v) => f1(c - v * k);
  let g = '';
  for (let v = -Math.floor(R / 10) * 10; v <= R; v += 10) {
    g += `<line class="gl${v === 0 ? ' major' : ''}" x1="${X(v)}" x2="${X(v)}" y1="0" y2="${size}"/>`;
    g += `<line class="gl${v === 0 ? ' major' : ''}" y1="${Y(v)}" y2="${Y(v)}" x1="0" x2="${size}"/>`;
  }
  g += `<circle class="zone ok" cx="${c}" cy="${c}" r="${f1(VERDICT.ok.error * k)}"/>`;
  g += `<circle class="zone good" cx="${c}" cy="${c}" r="${f1(VERDICT.good.error * k)}"/>`;
  g += `<circle class="goal" cx="${c}" cy="${c}" r="4"/>`;
  g += `<line class="miss" x1="${c}" y1="${c}" x2="${X(dx)}" y2="${Y(dy)}"/>`;
  g += `<circle class="got" cx="${X(dx)}" cy="${Y(dy)}" r="4"/>`;
  g += `<text class="lbl s" x="${size - 4}" y="${size - 5}" text-anchor="end">${R * 2} mm</text>`;
  return { svg: g, w: size, h: size, err, dx, dy };
}
