// The three.js stage: renderer, camera, orbit controls, lights, ground grid, shared materials, camera views and the
// render loop. Nothing here knows about bikes.
import * as THREE from 'three';
import { OrbitControls } from '../vendor/OrbitControls.js';
import { CSS2DRenderer } from '../vendor/CSS2DRenderer.js';

export const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

export const host = document.querySelector('#viewer');
export const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
host.prepend(renderer.domElement);
export const labels = new CSS2DRenderer();
labels.domElement.className = 'labels';
renderer.domElement.after(labels.domElement);

export const scene = new THREE.Scene();
export const camera = new THREE.PerspectiveCamera(35, 1, 10, 30000);
export const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.minDistance = 300;
controls.maxDistance = 8000;
scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8a8a, 1.6));
const sun = new THREE.DirectionalLight(0xffffff, 1.8);
sun.position.set(800, 2000, 1500);
scene.add(sun);
const fill = new THREE.DirectionalLight(0xffffff, 0.6);
fill.position.set(-1500, 500, -1200);
scene.add(fill);

export const grid = new THREE.GridHelper(4000, 40);
grid.material.transparent = true;
grid.material.opacity = 0.5;
scene.add(grid);

// Materials follow the CSS color tokens; makeMaterials() runs again when the color scheme changes.
// Parts added later (rider, cockpit, drivetrain) should add their materials here too, so dark mode restyles them.
export const mats = {};
const materialMakers = [];
export function addMaterials(fn) { materialMakers.push(fn); fn(mats, css); }
// Every material in mats (nested objects too), so a theme change can free the old set.
function allMaterials(o, out = new Set()) {
  for (const v of Object.values(o)) {
    if (v?.isMaterial) out.add(v);
    else if (v && typeof v === 'object' && !Array.isArray(v) && !v.isColor && !v.isTexture) allMaterials(v, out);
  }
  return out;
}
export function makeMaterials() {
  const old = allMaterials(mats);
  makeMaterialsNow();
  // Free the previous set (callers redraw right after; a material still in use would simply be re-uploaded).
  const now = allMaterials(mats);
  for (const m of old) if (!now.has(m)) m.dispose();
}
function makeMaterialsNow() {
  mats.frame =new THREE.MeshStandardMaterial({ color: css('--frame'), metalness: 0.25, roughness: 0.35 });
  mats.ghost = new THREE.MeshStandardMaterial({ color: css('--ghost'), transparent: true, opacity: 0.32,
                                                depthWrite: false, roughness: 0.6 });
  mats.tire = new THREE.MeshStandardMaterial({ color: css('--tire'), roughness: 0.9 });
  mats.rim = new THREE.MeshStandardMaterial({ color: css('--rim'), metalness: 0.5, roughness: 0.4 });
  mats.spoke = new THREE.LineBasicMaterial({ color: css('--rim'), transparent: true, opacity: 0.7 });
  mats.dims = { line: {}, dash: {}, dot: {} };
  for (const st of ['n', 'hot', 'faint']) {
    const opts = { color: css(st === 'hot' ? '--hot' : '--dim'), depthTest: false, transparent: true,
                   opacity: st === 'faint' ? 0.15 : 1 };
    mats.dims.line[st] = new THREE.LineBasicMaterial(opts);
    mats.dims.dash[st] = new THREE.LineDashedMaterial({ ...opts, dashSize: 10, gapSize: 8, opacity: opts.opacity * 0.7 });
    mats.dims.dot[st] = new THREE.MeshBasicMaterial(opts);
  }
  for (const fn of materialMakers) fn(mats, css);
  scene.background = new THREE.Color(css('--scene'));
  grid.material.color = new THREE.Color(css('--grid'));
}

export function dispose(group) {
  if (!group) return;
  group.traverse((o) => {
    if (o.geometry && !o.geometry.userData.shared) o.geometry.dispose();  // parts3d caches shared geometries
    if (o.isInstancedMesh) o.dispose();                                    // frees its instance buffer
    if (o.element) o.element.remove();
  });
  group.removeFromParent();
}

// ---------- camera views ----------
const TARGET = new THREE.Vector3(120, 230, 0);
export const VIEWS = { three: [1700, 1000, 1900], side: [120, 300, 2600], front: [2700, 380, 0.1], top: [120, 2900, 0.1] };
// Tall framing (rider on the bike): aim higher and step back so the rider's head stays in view.
const TALL_TARGET = new THREE.Vector3(140, 520, 0);
let tall = false;
export function setTall(on) { tall = !!on; }
export function setCamera(name) {
  const p = VIEWS[name] ?? VIEWS.three;
  camera.position.set(...(tall ? [p[0] * 1.45 + 20, p[1] * 1.3 + 420, p[2] * 1.45] : p));
  controls.target.copy(tall ? TALL_TARGET : TARGET);
  controls.update();
}

// ---------- loop ----------
const tickers = [];
export function onFrame(fn) { tickers.push(fn); }
function tick(now) {
  for (const fn of tickers) fn(now);
  controls.update();
  renderer.render(scene, camera);
  labels.render(scene, camera);
  requestAnimationFrame(tick);
}

function resize() {
  const { clientWidth: w, clientHeight: h } = host;
  if (!w || !h) return;
  renderer.setSize(w, h);
  labels.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}

export function start() {
  makeMaterials();
  new ResizeObserver(resize).observe(host);
  resize();
  requestAnimationFrame(tick);
}
