// 3D landmark placement for the body scan's check view (ui/scan.js): the stored scan as a turnable point cloud,
// a list of landmarks, and click-on-the-body to place the selected one. Coordinates are the scan's canonical mm
// (y up, z forward, x = the person's left; see static/scan.js).
//
//   const v = open3d(host, { scan, mode, onPlace(key, point), lenText })   -> { update(), setMode(m), close() }
//
// Interaction: drag turns, scroll zooms, right-drag moves (OrbitControls). A click (no drag) on the scan puts the
// selected landmark on the nearest scan point under the pointer; clicking a landmark selects it. Picking a landmark
// in the list flies the camera close to it and says what to look for.
import * as THREE from 'three';
import { OrbitControls } from '../vendor/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from '../vendor/CSS2DRenderer.js';

// What each landmark is, in words a rider can find on their own body, and which of its coordinates count.
export const LANDMARKS = [
  ['top', 'Top of head', 'The highest point of your head. Only its height is used.'],
  ['notch', 'Breastbone notch', 'The dip at the top of your breastbone, between the inner ends of your collarbones. Only its height is used (torso length).'],
  ['acromionL', 'Left shoulder tip', 'The bony tip at the outer end of your left collarbone, on top of the shoulder, not the muscle below it. Sets shoulder width and arm length.'],
  ['acromionR', 'Right shoulder tip', 'The bony tip at the outer end of your right collarbone, on top of the shoulder, not the muscle below it.'],
  ['wristL', 'Left wrist', 'The middle of your left wrist, where the hand meets the forearm (the wrist crease). Arm length runs from the shoulder tip to here.'],
  ['wristR', 'Right wrist', 'The middle of your right wrist, where the hand meets the forearm.'],
  ['crotch', 'Crotch', 'Where your legs meet, as high as the scan shows. Only its height is used (inseam; 2.5 cm is added for the book method).'],
  ['kneeL', 'Left knee', 'The knee joint: the soft gap at the side of the knee, a little below the middle of the kneecap. Only its height is used.'],
  ['kneeR', 'Right knee', 'The knee joint on the right leg. Only its height is used.'],
  ['ankleL', 'Left ankle', 'The middle of the round ankle bone on the outside of the left ankle. Only its height is used.'],
  ['ankleR', 'Right ankle', 'The round ankle bone on the outside of the right ankle. Only its height is used.'],
  ['heel', 'Heel', 'The back of the heel, on the floor. Heel to toe gives foot length.'],
  ['toe', 'Toe', 'The tip of your longest toe on the same foot.'],
];
const INFO = Object.fromEntries(LANDMARKS.map(([k, n, d]) => [k, { name: n, what: d }]));

export function open3d(host, { scan, mode, onPlace, lenText }) {
  host.innerHTML = `<div class="s3-stage"></div>
    <ol class="s3-list" aria-label="Landmarks">${LANDMARKS.map(([k, n]) => `<li><button type="button" data-k="${k}" aria-pressed="false">${n}</button></li>`).join('')}</ol>
    <div class="s3-help" aria-live="polite"></div>
    <div class="s3-tools"><button type="button" data-act="whole">Whole body</button></div>`;
  const stage = host.querySelector('.s3-stage');
  const css = getComputedStyle(document.body);
  const col = (n) => css.getPropertyValue(n).trim();

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(devicePixelRatio || 1);
  stage.append(renderer.domElement);
  const labels = new CSS2DRenderer();
  labels.domElement.className = 's3-labels';
  stage.append(labels.domElement);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(col('--map-bg') || '#fdfcf9');
  const camera = new THREE.PerspectiveCamera(30, 1, 10, 20000);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.screenSpacePanning = true;

  // the scan: round points, world-sized (7 mm) so they close into a surface as you zoom in
  const P = scan.points, C = scan.colors;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(P, 3));
  const grey = new Float32Array(P.length).fill(0.62);
  // the scan's colours are sRGB bytes; three.js wants linear vertex colours (it converts back on output)
  const lin = (v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const photo = C ? Float32Array.from(C, lin) : grey;
  geo.setAttribute('color', new THREE.BufferAttribute(mode === 'photo' && C ? photo : grey, 3));
  const dot = document.createElement('canvas');
  dot.width = dot.height = 32;
  const dg = dot.getContext('2d');
  dg.beginPath(); dg.arc(16, 16, 15, 0, 2 * Math.PI); dg.fillStyle = '#fff'; dg.fill();
  const sprite = new THREE.CanvasTexture(dot);
  // dot size from the scan's own spacing (a body's skin is ~1.9 m² at 1780 mm), so sparse scans still close up
  const spacing = Math.sqrt((1.9e6 * (scan.landmarks.top[1] / 1780) ** 2) / (P.length / 3));
  const mat = new THREE.PointsMaterial({ size: Math.min(36, Math.max(11, spacing * 3)), sizeAttenuation: true, vertexColors: true, map: sprite, alphaTest: 0.5 });
  const cloud = new THREE.Points(geo, mat);
  scene.add(cloud);
  // floor grid for orientation
  const grid = new THREE.GridHelper(1600, 16, col('--map-grid-major') || '#d9d4c8', col('--map-grid') || '#ece8df');
  scene.add(grid);

  // landmarks: spheres + labels
  const marks = {};
  const sph = new THREE.SphereGeometry(9, 20, 14);
  const matFor = (c) => new THREE.MeshBasicMaterial({ color: c, depthTest: false, transparent: true, opacity: 0.95 });
  const mOn = matFor(col('--hot') || '#047857'), mOff = matFor(col('--frame') || '#c2410c');
  mOff.opacity = 0.55;   // the others stay visible (even through the body) but don't compete with the selected one
  for (const [k, name] of LANDMARKS) {
    const m = new THREE.Mesh(sph, mOff);
    m.renderOrder = 5;
    m.userData.key = k;
    const el = document.createElement('div');
    el.className = 's3-label';
    el.textContent = name;
    const lab = new CSS2DObject(el);
    lab.position.set(14, 10, 0);
    m.add(lab);
    scene.add(m);
    marks[k] = m;
  }
  // where a click would land
  const hover = new THREE.Mesh(new THREE.SphereGeometry(6, 16, 10), new THREE.MeshBasicMaterial({ color: col('--ink') || '#1d1d1b', depthTest: false, transparent: true, opacity: 0.6 }));
  hover.renderOrder = 6;
  hover.visible = false;
  scene.add(hover);

  let selected = 'acromionL';
  const H = scan.landmarks.top[1];
  const whole = () => fly(new THREE.Vector3(0, H * 0.52, 0), new THREE.Vector3(0.35, 0.12, 1).normalize(), H * 2.15);

  function update() {
    for (const [k, m] of Object.entries(marks)) {
      m.position.fromArray(scan.landmarks[k]);
      m.material = k === selected ? mOn : mOff;
      m.scale.setScalar(k === selected ? 1 : 0.6);
      m.children[0].element.classList.toggle('on', k === selected);
    }
    host.querySelectorAll('.s3-list [data-k]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.k === selected));
    const p = scan.landmarks[selected];
    host.querySelector('.s3-help').innerHTML = `<b>${INFO[selected].name}</b>: ${INFO[selected].what}
      <span class="muted">Now at ${lenText(p[1])} high. Click on the scan to move it there.</span>`;
  }

  // camera moves: smooth, unless the reader asked for less motion
  let flight = null;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  function fly(target, dir, dist) {
    const to = { t: target.clone(), p: target.clone().addScaledVector(dir, dist) };
    if (still) { controls.target.copy(to.t); camera.position.copy(to.p); return; }
    flight = { from: { t: controls.target.clone(), p: camera.position.clone() }, to, t0: performance.now() };
  }
  function focus(k) {
    const p = new THREE.Vector3().fromArray(scan.landmarks[k]);
    // look from the side the landmark is on: front for most, from the outside for shoulders/wrists/knees/ankles
    const side = k.endsWith('L') ? 1 : k.endsWith('R') ? -1 : 0;
    const dir = k === 'heel' ? new THREE.Vector3(0.9, 0.3, -0.4) : k === 'toe' ? new THREE.Vector3(0.6, 0.5, 1)
      : new THREE.Vector3(side * 0.8, k.startsWith('acromion') ? 0.6 : 0.15, 1);
    fly(p, dir.normalize(), k === 'top' ? 900 : 650);
  }

  // picking: the nearest scan point under the pointer (the front-most one along the ray)
  const ray = new THREE.Raycaster();
  ray.params.Points.threshold = Math.max(5, spacing * 0.7);
  const ndc = new THREE.Vector2();
  const at = (e) => {
    const r = renderer.domElement.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
  };
  const pickMark = () => {
    const hits = ray.intersectObjects(Object.values(marks), false);
    return hits.length ? hits[0].object.userData.key : null;
  };
  const pickScan = () => {
    const hits = ray.intersectObject(cloud, false);
    return hits.length ? hits[0].point && new THREE.Vector3().fromBufferAttribute(geo.attributes.position, hits[0].index) : null;
  };
  let down = null;
  const el = renderer.domElement;
  el.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY, b: e.button, t: performance.now() }; });
  el.addEventListener('pointermove', (e) => {
    if (down) { hover.visible = false; return; }
    at(e);
    const p = pickScan();
    hover.visible = !!p;
    if (p) hover.position.copy(p);
    el.style.cursor = pickMark() ? 'pointer' : p ? 'crosshair' : '';
  });
  el.addEventListener('pointerleave', () => { hover.visible = false; });
  el.addEventListener('pointerup', (e) => {
    const d = down; down = null;
    if (!d || d.b !== 0 || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5 || performance.now() - d.t > 600) return;   // a drag turned the view
    at(e);
    const k = pickMark();
    if (k && k !== selected) { selected = k; update(); return; }
    const p = pickScan();
    if (!p) return;
    onPlace(selected, [Math.round(p.x), Math.round(p.y), Math.round(p.z)]);
    update();
  });
  host.querySelector('.s3-list').addEventListener('click', (e) => {
    const b = e.target.closest('[data-k]');
    if (!b) return;
    selected = b.dataset.k;
    update();
    focus(selected);
  });
  host.querySelector('[data-act=whole]').onclick = whole;

  const resize = () => {
    const { clientWidth: w, clientHeight: h } = stage;
    if (!w || !h) return;
    renderer.setSize(w, h); labels.setSize(w, h);
    camera.aspect = w / h; camera.updateProjectionMatrix();
  };
  const ro = new ResizeObserver(resize);
  ro.observe(stage);
  resize();
  camera.position.set(0, H * 0.6, H * 2.2);
  whole();
  if (still) controls.update();
  update();

  let alive = true;
  (function tick(now) {
    if (!alive) return;
    if (flight) {
      const f = Math.min(1, (now - flight.t0) / 600), s = 0.5 - Math.cos(Math.PI * f) / 2;
      controls.target.lerpVectors(flight.from.t, flight.to.t, s);
      camera.position.lerpVectors(flight.from.p, flight.to.p, s);
      if (f >= 1) flight = null;
    }
    controls.update();
    renderer.render(scene, camera);
    labels.render(scene, camera);
    requestAnimationFrame(tick);
  })(performance.now());

  return {
    update,
    setMode(m) { geo.attributes.color.array.set(m === 'photo' && C ? photo : grey); geo.attributes.color.needsUpdate = true; },
    close() {
      alive = false;
      ro.disconnect();
      controls.dispose();
      geo.dispose(); mat.dispose(); sprite.dispose(); sph.dispose(); mOn.dispose(); mOff.dispose();
      renderer.dispose(); renderer.forceContextLoss();
      host.innerHTML = '';
    },
    get selected() { return selected; },
  };
}
