// Body scan maths: a phone LiDAR scan (PLY, OBJ, STL or GLB) -> an upright point cloud in mm -> landmarks ->
// the body measurements fit.js uses, plus how thick each part of the body is (for the 3D rider's shape).
//
// Pure functions, no DOM, no three.js. Units mm. Canonical frame of a prepared scan:
//   y up (0 = the floor), z forward (the way the toes point), x = the person's LEFT; feet centred on x = z = 0.
// (Right-handed: x = y × z.) The front view looks at the person from +z: their left is on the right of the picture.
//
//   parseScan(buffer, fileName)   -> { positions: Float32Array (xyz, file units), triangles: Uint32Array | null }
//   prepareScan(parsed)           -> { points: Float32Array (canonical mm), info }  (throws ScanError with advice)
//   findLandmarks(points)         -> landmarks { top, crotch, notch, acromionL/R, wristL/R, kneeL/R, ankleL/R, heel, toe }
//   measureScan(points, lm)       -> { height, inseam, inseamScan, torso, arm, shoulder_width, foot_length,
//                                      knee_height, ankle_height, shape: { part: factor }, girth: {...} }
//   packPoints / unpackPoints     -> compact storage (Int16 mm, base64)
//
// How the landmarks are found (FIT.md, "Body scan", says the same for riders):
//   * slices: the cloud is cut into thin horizontal slabs; legs, arms and torso are told apart by where the points are.
//   * crotch: going up from the knees, the lowest slab where the gap between the two thighs closes.
//   * acromion (shoulder tip): along the top edge of the front silhouette, the bend where the shoulder line turns into
//     the arm (the scan should be taken with the arms held 30-45° away from the body).
//   * wrist: the narrowest cross-section near the end of each arm. Arm = acromion to wrist + 0.4 hand (fist centre).
//   * sternal notch: on the midline, where the front of the chest steps back to the neck.
//   * knee: the narrowest part of the leg between the calf and the thigh; ankle: narrowest part just above the foot.
//   * foot: heel to toe of the feet resting on the floor (barefoot).
// Every landmark can be moved by hand in the app; measureScan() recomputes from wherever they are.

export class ScanError extends Error {}

const ANTHRO_HAND = 0.108;      // wrist to fingertip / height (fit-data.js ANTHRO.hand)
const GRIP_FROM_WRIST = 0.4;    // fist centre, in hand lengths past the wrist (fit-data.js MODEL.gripFromWrist)
// A scan sees the crotch where the skin (or tight shorts) is; the cycling ("book") inseam is measured with a book
// pressed up firmly, typically 2-4 cm higher. The app shows this and lets the rider type a measured inseam instead.
export const BOOK_INSEAM_ADD = 25;
const ACROMION_IN = 20;   // silhouette shoulder bend -> bony shoulder tip, mm (see findLandmarks)

// Rough adult reference sizes for a 1780 mm person, used only to scale the mannequin's parts up or down
// (semi-axes and radii in mm; a radius here is a girth / 2π).
export const SHAPE_REF = {
  thigh: 92, shank: 60, upperArm: 50, forearm: 44, neck: 61,
  chestW: 165, chestD: 122, bellyW: 152, bellyD: 112, pelvisW: 175, pelvisD: 118, headW: 77, headD: 98,
};

// ---------------------------------------------------------------------------------------------------------------
// Parsing. A parsed scan:
//   { positions: Float32Array xyz, triangles: Uint32Array | null,
//     colors: Uint8Array rgb per vertex | null,                         (PLY colour, OBJ "v x y z r g b", glTF COLOR_0)
//     cornerUV: Float32Array uv per triangle corner | null, triTex: Uint16Array texture per triangle | null,
//     textures: [{ name, bytes?, mime? }], flipV }                       (OBJ + MTL + image, glTF baseColorTexture)
// Images are decoded by decodeTextures() (async, browser) into parsed.images: [{ width, height, data } | null].
// ---------------------------------------------------------------------------------------------------------------

const MESH_EXT = ['ply', 'obj', 'stl', 'glb', 'gltf', 'usdz'];
const extOf = (n) => (n.split('.').pop() || '').toLowerCase();

/** files: [{ name, buffer }] (one mesh file, plus an OBJ's .mtl and images), or (buffer, name) for one file. */
export function parseScan(files, name = '') {
  if (files instanceof ArrayBuffer) files = [{ name, buffer: files }];
  const main = files.find((f) => MESH_EXT.includes(extOf(f.name))) ?? files[0];
  const buffer = main.buffer;
  const ext = extOf(main.name);
  const head = new TextDecoder().decode(new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 256)));
  let parsed;
  if (head.startsWith('ply')) parsed = parsePly(buffer);
  else if (head.startsWith('glTF')) parsed = parseGlb(buffer);
  else if (ext === 'usdz' || head.startsWith('PK')) {
    throw new ScanError('USDZ files can\'t be read here. In the scanning app, export as PLY, OBJ, STL or GLB instead.');
  } else if (ext === 'stl' || isBinaryStl(buffer)) parsed = parseStl(buffer);
  else if (ext === 'obj' || /^\s*(#|v |o |g |mtllib)/m.test(head)) parsed = parseObj(buffer, files);
  else if (ext === 'gltf') throw new ScanError('A .gltf file keeps its data in separate files. Export as GLB (one file) instead.');
  else throw new ScanError('This file type isn\'t supported. Export the scan as PLY, OBJ, STL or GLB.');
  return { colors: null, cornerUV: null, triTex: null, textures: [], flipV: false, ...parsed };
}

const PLY_TYPES = {
  char: ['getInt8', 1], int8: ['getInt8', 1], uchar: ['getUint8', 1], uint8: ['getUint8', 1],
  short: ['getInt16', 2], int16: ['getInt16', 2], ushort: ['getUint16', 2], uint16: ['getUint16', 2],
  int: ['getInt32', 4], int32: ['getInt32', 4], uint: ['getUint32', 4], uint32: ['getUint32', 4],
  float: ['getFloat32', 4], float32: ['getFloat32', 4], double: ['getFloat64', 8], float64: ['getFloat64', 8],
};

function parsePly(buffer) {
  const bytes = new Uint8Array(buffer);
  let end = -1;
  const marker = 'end_header';
  for (let i = 0; i < Math.min(bytes.length, 65536); i++) {
    if (bytes[i] === 101 && new TextDecoder().decode(bytes.subarray(i, i + marker.length)) === marker) {
      end = i + marker.length;
      while (end < bytes.length && bytes[end] !== 10) end++;
      end++;
      break;
    }
  }
  if (end < 0) throw new ScanError('This PLY file has no header end; it may be damaged.');
  const lines = new TextDecoder().decode(bytes.subarray(0, end)).split(/\r?\n/);
  let format = 'ascii';
  const elements = [];
  for (const line of lines) {
    const w = line.trim().split(/\s+/);
    if (w[0] === 'format') format = w[1];
    else if (w[0] === 'element') elements.push({ name: w[1], count: +w[2], props: [] });
    else if (w[0] === 'property' && elements.length) {
      const el = elements[elements.length - 1];
      if (w[1] === 'list') el.props.push({ list: true, countType: w[2], type: w[3], name: w[4] });
      else el.props.push({ type: w[1], name: w[2] });
    }
  }
  const vEl = elements.find((e) => e.name === 'vertex');
  if (!vEl) throw new ScanError('This PLY file has no vertices.');
  const positions = new Float32Array(vEl.count * 3);
  const tris = [];
  const ix = ['x', 'y', 'z'].map((k) => vEl.props.findIndex((p) => p.name === k));
  if (ix.some((i) => i < 0)) throw new ScanError('This PLY file has no x, y, z vertex coordinates.');
  // colour: red/green/blue (or diffuse_*), bytes 0-255 or floats 0-1
  const cx = ['red', 'green', 'blue'].map((k) => vEl.props.findIndex((p) => p.name === k || p.name === `diffuse_${k}`));
  const hasColor = cx.every((i) => i >= 0);
  const colors = hasColor ? new Uint8Array(vEl.count * 3) : null;
  const toByte = (v, type) => (/float|double/.test(type) ? Math.round(Math.min(1, Math.max(0, v)) * 255) : type.includes('16') || type === 'short' || type === 'ushort' ? v >> 8 : v);
  const colorTypes = hasColor ? cx.map((i) => vEl.props[i].type) : null;

  if (format === 'ascii') {
    const text = new TextDecoder().decode(bytes.subarray(end));
    let pos = 0;
    const nextLine = () => {
      const nl = text.indexOf('\n', pos);
      const line = text.slice(pos, nl < 0 ? text.length : nl);
      pos = nl < 0 ? text.length : nl + 1;
      return line;
    };
    for (const el of elements) {
      for (let n = 0; n < el.count; n++) {
        const w = nextLine().trim().split(/\s+/).map(Number);
        if (el === vEl) {
          for (let k = 0; k < 3; k++) positions[n * 3 + k] = w[ix[k]];
          if (colors) for (let k = 0; k < 3; k++) colors[n * 3 + k] = toByte(w[cx[k]], colorTypes[k]);
        } else if (el.name === 'face') {
          const c = w[0];
          for (let k = 1; k + 1 < c; k++) tris.push(w[1], w[1 + k], w[2 + k]);
        }
      }
    }
  } else {
    const little = format === 'binary_little_endian';
    if (!little && format !== 'binary_big_endian') throw new ScanError(`Unknown PLY format "${format}".`);
    const dv = new DataView(buffer);
    let off = end;
    const read = (type) => {
      const t = PLY_TYPES[type];
      if (!t) throw new ScanError(`Unknown PLY property type "${type}".`);
      const v = dv[t[0]](off, little);
      off += t[1];
      return v;
    };
    for (const el of elements) {
      const fixed = el.props.every((p) => !p.list);
      if (el === vEl && fixed) {
        const offs = []; let stride = 0;
        for (const p of el.props) { offs.push(stride); stride += PLY_TYPES[p.type][1]; }
        const getters = ix.map((i) => PLY_TYPES[el.props[i].type][0]);
        const cget = hasColor ? cx.map((i) => PLY_TYPES[el.props[i].type][0]) : null;
        for (let n = 0; n < el.count; n++) {
          const base = off + n * stride;
          for (let k = 0; k < 3; k++) positions[n * 3 + k] = dv[getters[k]](base + offs[ix[k]], little);
          if (colors) for (let k = 0; k < 3; k++) colors[n * 3 + k] = toByte(dv[cget[k]](base + offs[cx[k]], little), colorTypes[k]);
        }
        off += el.count * stride;
        continue;
      }
      for (let n = 0; n < el.count; n++) {
        for (let pi = 0; pi < el.props.length; pi++) {
          const p = el.props[pi];
          if (p.list) {
            const c = read(p.countType);
            const idx = [];
            for (let k = 0; k < c; k++) idx.push(read(p.type));
            if (el.name === 'face' && (p.name === 'vertex_indices' || p.name === 'vertex_index')) {
              for (let k = 1; k + 1 < c; k++) tris.push(idx[0], idx[k], idx[k + 1]);
            }
          } else {
            const v = read(p.type);
            if (el === vEl) {
              const k = ix.indexOf(pi); if (k >= 0) positions[n * 3 + k] = v;
              const kc = hasColor ? cx.indexOf(pi) : -1; if (kc >= 0) colors[n * 3 + kc] = toByte(v, p.type);
            }
          }
        }
      }
    }
  }
  return { positions, colors, triangles: tris.length ? Uint32Array.from(tris) : null };
}

// OBJ: v (optionally with r g b), vt, f v/vt/vn, usemtl; the .mtl's map_Kd names the image for each material.
function parseObj(buffer, files = []) {
  const text = new TextDecoder().decode(buffer);
  const pos = [], col = [], vt = [];
  const tris = [], cuv = [], ttex = [];
  let anyColor = false, anyUV = false;
  let mtllib = null, mat = -1;
  const matNames = [];
  let i = 0;
  const n = text.length;
  while (i < n) {
    let j = text.indexOf('\n', i);
    if (j < 0) j = n;
    const c0 = text.charCodeAt(i), c1 = text.charCodeAt(i + 1), c2 = text.charCodeAt(i + 2);
    if (c0 === 118 && (c1 === 32 || c1 === 9)) {                     // "v "
      const w = text.slice(i + 2, j).trim().split(/\s+/);
      pos.push(+w[0], +w[1], +w[2]);
      if (w.length >= 6) { anyColor = true; col.push(+w[3], +w[4], +w[5]); } else col.push(-1, -1, -1);
    } else if (c0 === 118 && c1 === 116 && (c2 === 32 || c2 === 9)) { // "vt "
      const w = text.slice(i + 3, j).trim().split(/\s+/);
      vt.push(+w[0], +w[1]);
    } else if (c0 === 102 && (c1 === 32 || c1 === 9)) {               // "f "
      const w = text.slice(i + 2, j).trim().split(/\s+/);
      const nv = pos.length / 3, nt = vt.length / 2;
      const vi = [], ti = [];
      for (const s of w) {
        const parts = s.split('/');
        const v = parseInt(parts[0], 10); vi.push(v < 0 ? nv + v : v - 1);
        const t = parts[1] ? parseInt(parts[1], 10) : NaN; ti.push(Number.isNaN(t) ? -1 : t < 0 ? nt + t : t - 1);
      }
      for (let k = 1; k + 1 < vi.length; k++) {
        tris.push(vi[0], vi[k], vi[k + 1]);
        for (const c of [0, k, k + 1]) {
          const t = ti[c];
          if (t >= 0) { anyUV = true; cuv.push(vt[t * 2], vt[t * 2 + 1]); } else cuv.push(NaN, NaN);
        }
        ttex.push(Math.max(0, mat));
      }
    } else if (text.startsWith('usemtl', i)) {
      const name = text.slice(i + 6, j).trim();
      mat = matNames.indexOf(name);
      if (mat < 0) { matNames.push(name); mat = matNames.length - 1; }
    } else if (text.startsWith('mtllib', i)) mtllib = text.slice(i + 6, j).trim();
    i = j + 1;
  }
  if (!pos.length) throw new ScanError('This OBJ file has no vertices.');
  // colours given as 0-1 (most) or 0-255
  let colors = null;
  if (anyColor) {
    const max = Math.max(...col.slice(0, 3000).filter((v) => v >= 0));
    const k = max > 1.001 ? 1 : 255;
    colors = Uint8Array.from(col, (v) => (v < 0 ? 160 : Math.round(Math.min(255, v * k))));
  }
  // textures: from the .mtl (if it was picked too), else any image picked alongside
  const textures = [];
  if (anyUV) {
    const byName = new Map(files.map((f) => [f.name.split(/[\\/]/).pop().toLowerCase(), f]));
    const mtlFile = (mtllib && byName.get(mtllib.split(/[\\/]/).pop().toLowerCase())) || files.find((f) => extOf(f.name) === 'mtl');
    const maps = new Map();
    if (mtlFile) {
      let cur = null;
      for (const line of new TextDecoder().decode(mtlFile.buffer).split(/\r?\n/)) {
        const w = line.trim().split(/\s+/);
        if (w[0] === 'newmtl') cur = w.slice(1).join(' ');
        else if (/^map_Kd$/i.test(w[0]) && cur != null) maps.set(cur, w[w.length - 1]);
      }
    }
    const images = files.filter((f) => /^(jpe?g|png|webp)$/.test(extOf(f.name)));
    const names = matNames.length ? matNames : [''];
    for (const m of names) {
      const want = maps.get(m)?.split(/[\\/]/).pop().toLowerCase();
      const f = (want && byName.get(want)) || (images.length === 1 || !want ? images[0] : null);
      textures.push(f ? { name: f.name, bytes: new Uint8Array(f.buffer), mime: extOf(f.name) === 'png' ? 'image/png' : 'image/jpeg' } : { name: want || m });
    }
  }
  return {
    positions: Float32Array.from(pos), colors, triangles: tris.length ? Uint32Array.from(tris) : null,
    cornerUV: anyUV ? Float32Array.from(cuv) : null, triTex: anyUV ? Uint16Array.from(ttex) : null, textures, flipV: true,
  };
}

function isBinaryStl(buffer) {
  if (buffer.byteLength < 84) return false;
  const n = new DataView(buffer).getUint32(80, true);
  return 84 + n * 50 === buffer.byteLength;
}

function parseStl(buffer) {
  if (isBinaryStl(buffer)) {
    const dv = new DataView(buffer);
    const n = dv.getUint32(80, true);
    const positions = new Float32Array(n * 9);
    for (let t = 0; t < n; t++) {
      const base = 84 + t * 50 + 12;
      for (let k = 0; k < 9; k++) positions[t * 9 + k] = dv.getFloat32(base + k * 4, true);
    }
    return { positions, triangles: Uint32Array.from({ length: n * 3 }, (_, k) => k) };
  }
  const text = new TextDecoder().decode(buffer);
  const pos = [];
  for (const m of text.matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)) pos.push(+m[1], +m[2], +m[3]);
  if (!pos.length) throw new ScanError('This STL file has no triangles.');
  return { positions: Float32Array.from(pos), triangles: Uint32Array.from({ length: pos.length / 3 }, (_, k) => k) };
}

// glTF binary: every mesh primitive's POSITION, indices, COLOR_0 and TEXCOORD_0 + base colour texture, with the node
// transforms applied.
function parseGlb(buffer) {
  const dv = new DataView(buffer);
  let off = 12;
  let json = null, bin = null;
  while (off + 8 <= buffer.byteLength) {
    const len = dv.getUint32(off, true), type = dv.getUint32(off + 4, true);
    const chunk = buffer.slice(off + 8, off + 8 + len);
    if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(chunk));
    else if (type === 0x004e4942) bin = chunk;
    off += 8 + len;
  }
  if (!json) throw new ScanError('This GLB file has no scene data.');
  const req = json.extensionsRequired || [];
  if (req.some((e) => /draco|meshopt/i.test(e))) {
    throw new ScanError('This GLB is compressed (Draco or meshopt), which can\'t be read here. Export as PLY or OBJ instead.');
  }
  if (!bin) throw new ScanError('This GLB file has no binary data.');
  const NORM = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 };
  const acc = (i) => {
    const a = json.accessors[i], bv = json.bufferViews[a.bufferView];
    const comps = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type];
    const size = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }[a.componentType];
    const get = { 5120: 'getInt8', 5121: 'getUint8', 5122: 'getInt16', 5123: 'getUint16', 5125: 'getUint32', 5126: 'getFloat32' }[a.componentType];
    const stride = bv.byteStride || comps * size;
    const base = (bv.byteOffset || 0) + (a.byteOffset || 0);
    const v = new DataView(bin);
    const div = a.normalized && NORM[a.componentType] ? NORM[a.componentType] : 1;
    const out = new Float64Array(a.count * comps);
    for (let n = 0; n < a.count; n++) for (let k = 0; k < comps; k++) out[n * comps + k] = v[get](base + n * stride + k * size, true) / div;
    return { data: out, comps };
  };
  // textures referenced by materials -> index into our textures list
  const texOf = new Map();
  const textures = [];
  const textureFor = (matIndex) => {
    const ti = json.materials?.[matIndex]?.pbrMetallicRoughness?.baseColorTexture?.index;
    if (ti == null) return -1;
    const src = json.textures?.[ti]?.source;
    if (src == null) return -1;
    if (!texOf.has(src)) {
      const img = json.images[src];
      let bytes = null;
      if (img.bufferView != null) {
        const bv = json.bufferViews[img.bufferView];
        bytes = new Uint8Array(bin, bv.byteOffset || 0, bv.byteLength);
      } else if (img.uri?.startsWith('data:')) {
        const b = atob(img.uri.split(',')[1]);
        bytes = Uint8Array.from(b, (ch) => ch.charCodeAt(0));
      }
      texOf.set(src, textures.length);
      textures.push(bytes ? { name: img.name || `image ${src}`, bytes, mime: img.mimeType || 'image/jpeg' } : { name: img.uri || `image ${src}` });
    }
    return texOf.get(src);
  };
  const pos = [], tris = [], col = [], cuv = [], ttex = [];
  let anyColor = false, anyUV = false;
  const mat4 = (node) => {
    if (node.matrix) return node.matrix.slice();
    const [x, y, z, w] = node.rotation || [0, 0, 0, 1], s = node.scale || [1, 1, 1], t = node.translation || [0, 0, 0];
    return [
      (1 - 2 * (y * y + z * z)) * s[0], 2 * (x * y + z * w) * s[0], 2 * (x * z - y * w) * s[0], 0,
      2 * (x * y - z * w) * s[1], (1 - 2 * (x * x + z * z)) * s[1], 2 * (y * z + x * w) * s[1], 0,
      2 * (x * z + y * w) * s[2], 2 * (y * z - x * w) * s[2], (1 - 2 * (x * x + y * y)) * s[2], 0,
      t[0], t[1], t[2], 1,
    ];
  };
  const mul = (a, b) => {
    const o = new Array(16).fill(0);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
    return o;
  };
  const visit = (ni, parent) => {
    const node = json.nodes[ni];
    const m = mul(parent, mat4(node));
    if (node.mesh != null) {
      for (const prim of json.meshes[node.mesh].primitives) {
        if (prim.mode != null && prim.mode !== 4 && prim.mode !== 0) continue;
        const p = acc(prim.attributes.POSITION).data;
        const base = pos.length / 3;
        for (let n = 0; n < p.length; n += 3) {
          const x = p[n], y = p[n + 1], z = p[n + 2];
          pos.push(m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]);
        }
        const nv = p.length / 3;
        if (prim.attributes.COLOR_0 != null) {
          anyColor = true;
          const { data, comps } = acc(prim.attributes.COLOR_0);
          for (let n = 0; n < nv; n++) col.push(data[n * comps] * 255, data[n * comps + 1] * 255, data[n * comps + 2] * 255);
        } else for (let n = 0; n < nv; n++) col.push(-1, -1, -1);
        const tex = prim.material != null ? textureFor(prim.material) : -1;
        const uv = tex >= 0 && prim.attributes.TEXCOORD_0 != null ? acc(prim.attributes.TEXCOORD_0).data : null;
        if (prim.mode !== 0) {
          const idx = prim.indices != null ? acc(prim.indices).data : Float64Array.from({ length: nv }, (_, k) => k);
          for (let k = 0; k + 2 < idx.length; k += 3) {
            for (let c = 0; c < 3; c++) {
              const v = idx[k + c];
              tris.push(base + v);
              if (uv) { anyUV = true; cuv.push(uv[v * 2], uv[v * 2 + 1]); } else cuv.push(NaN, NaN);
            }
            ttex.push(Math.max(0, tex));
          }
        }
      }
    }
    for (const c of node.children || []) visit(c, m);
  };
  const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const scene = json.scenes?.[json.scene ?? 0];
  const roots = scene ? scene.nodes : json.nodes.map((_, i) => i);
  for (const r of roots) visit(r, I);
  if (!pos.length) throw new ScanError('This GLB file has no mesh.');
  return {
    positions: Float32Array.from(pos), triangles: tris.length ? Uint32Array.from(tris) : null,
    colors: anyColor ? Uint8Array.from(col, (v) => (v < 0 ? 160 : Math.round(Math.min(255, v)))) : null,
    cornerUV: anyUV ? Float32Array.from(cuv) : null, triTex: anyUV ? Uint16Array.from(ttex) : null, textures, flipV: false,
  };
}

/**
 * Decode the textures (browser only: createImageBitmap + OffscreenCanvas, works in workers). Large images are
 * scaled to at most 4096 px a side (plenty for one colour every 6 mm). Sets parsed.images and returns notes.
 */
export async function decodeTextures(parsed) {
  const notes = [];
  parsed.images = [];
  for (const t of parsed.textures) {
    if (!t.bytes) { parsed.images.push(null); notes.push(`The texture image ${t.name} wasn't picked, so that part has no colour. Pick the image together with the .obj and .mtl.`); continue; }
    try {
      const bmp = await createImageBitmap(new Blob([t.bytes], { type: t.mime }));
      const k = Math.min(1, 4096 / Math.max(bmp.width, bmp.height));
      const w = Math.max(1, Math.round(bmp.width * k)), h = Math.max(1, Math.round(bmp.height * k));
      const cv = new OffscreenCanvas(w, h);
      const g = cv.getContext('2d');
      g.drawImage(bmp, 0, 0, w, h);
      parsed.images.push({ width: w, height: h, data: g.getImageData(0, 0, w, h).data });
      bmp.close?.();
    } catch (e) {
      parsed.images.push(null);
      notes.push(`The texture ${t.name} couldn't be read (${e.message}); colours are missing where it was used.`);
    }
  }
  return notes;
}

// ---------------------------------------------------------------------------------------------------------------
// Preparing: units, surface sampling, up direction, floor and clutter, facing direction, centring
// A "cloud" here is { p: Float32Array xyz, c: Uint8Array rgb | null } kept in step.
// ---------------------------------------------------------------------------------------------------------------

function bbox(p) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const v = p[i + k];
      if (v < lo[k]) lo[k] = v;
      if (v > hi[k]) hi[k] = v;
    }
  }
  return { lo, hi, size: hi.map((h, k) => h - lo[k]) };
}

// Keep the points (and colours) where keep(pointIndex) is true.
function keepCloud(cl, keep) {
  const n = cl.p.length / 3;
  const idx = [];
  for (let i = 0; i < n; i++) if (keep(i)) idx.push(i);
  const p = new Float32Array(idx.length * 3), c = cl.c ? new Uint8Array(idx.length * 3) : null;
  idx.forEach((i, k) => {
    p[k * 3] = cl.p[i * 3]; p[k * 3 + 1] = cl.p[i * 3 + 1]; p[k * 3 + 2] = cl.p[i * 3 + 2];
    if (c) { c[k * 3] = cl.c[i * 3]; c[k * 3 + 1] = cl.c[i * 3 + 1]; c[k * 3 + 2] = cl.c[i * 3 + 2]; }
  });
  return { p, c };
}

// One point (and its colour) per voxel of `cell` mm.
export function thinCloud(cl, cell) {
  const seen = new Set();
  const p = cl.p;
  return keepCloud(cl, (i) => {
    const key = `${Math.floor(p[i * 3] / cell)},${Math.floor(p[i * 3 + 1] / cell)},${Math.floor(p[i * 3 + 2] / cell)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
export const thin = (p, cell) => thinCloud({ p, c: null }, cell).p;

// The colour of a point on triangle t at barycentric (1-u-v, u, v): from the texture, else vertex colours.
function colorer(parsed) {
  const { colors, cornerUV, triTex, images, flipV, triangles } = parsed;
  const hasTex = cornerUV && images && images.some(Boolean);
  if (!hasTex && !colors) return null;
  const tex = (t, uu, vv, out) => {
    const img = images[triTex ? triTex[t] : 0];
    if (!img) return false;
    const a = t * 6;
    const U = cornerUV[a] * (1 - uu - vv) + cornerUV[a + 2] * uu + cornerUV[a + 4] * vv;
    const V = cornerUV[a + 1] * (1 - uu - vv) + cornerUV[a + 3] * uu + cornerUV[a + 5] * vv;
    if (!Number.isFinite(U) || !Number.isFinite(V)) return false;
    const fu = U - Math.floor(U), fv = V - Math.floor(V);
    const x = Math.min(img.width - 1, Math.floor(fu * img.width));
    const y = Math.min(img.height - 1, Math.floor((flipV ? 1 - fv : fv) * img.height));
    const o = (y * img.width + x) * 4;
    out[0] = img.data[o]; out[1] = img.data[o + 1]; out[2] = img.data[o + 2];
    return true;
  };
  const vert = (t, uu, vv, out) => {
    if (!colors) return false;
    const a = triangles[t * 3] * 3, b = triangles[t * 3 + 1] * 3, c = triangles[t * 3 + 2] * 3;
    for (let k = 0; k < 3; k++) out[k] = colors[a + k] * (1 - uu - vv) + colors[b + k] * uu + colors[c + k] * vv;
    return true;
  };
  return (t, uu, vv, out) => (hasTex && tex(t, uu, vv, out)) || vert(t, uu, vv, out) || ((out[0] = out[1] = out[2] = 150), true);
}

// Vertices plus points spread over big triangles, so a coarse mesh still gives full slices. Colours follow.
export function surfacePoints(parsed, scale, spacing = 6, cap = 900000) {
  const pos = parsed.positions, tris = parsed.triangles;
  const color = colorer(parsed);
  const out = [], cols = color ? [] : null;
  const tmp = [0, 0, 0];
  // each vertex's colour: its own, or the texture at the first triangle corner that uses it
  let firstCorner = null;
  if (color && !parsed.colors && tris) {
    firstCorner = new Int32Array(pos.length / 3).fill(-1);
    for (let k = 0; k < tris.length; k++) if (firstCorner[tris[k]] < 0) firstCorner[tris[k]] = k;
  }
  for (let i = 0; i < pos.length; i += 3) {
    out.push(pos[i] * scale, pos[i + 1] * scale, pos[i + 2] * scale);
    if (cols) {
      if (parsed.colors) cols.push(parsed.colors[i], parsed.colors[i + 1], parsed.colors[i + 2]);
      else {
        const k = firstCorner ? firstCorner[i / 3] : -1;
        if (k >= 0) { const t = Math.floor(k / 3), c = k % 3; color(t, c === 1 ? 1 : 0, c === 2 ? 1 : 0, tmp); } else tmp[0] = tmp[1] = tmp[2] = 150;
        cols.push(tmp[0], tmp[1], tmp[2]);
      }
    }
  }
  if (tris) {
    let area = 0;
    const A = new Float64Array(tris.length / 3);
    for (let t = 0; t < tris.length; t += 3) {
      const a = tris[t] * 3, b = tris[t + 1] * 3, c = tris[t + 2] * 3;
      const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
      const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
      const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
      A[t / 3] = 0.5 * Math.hypot(cx, cy, cz) * scale * scale;
      area += A[t / 3];
    }
    const s = Math.max(spacing, Math.sqrt(area / cap));
    let seed = 12345;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    for (let t = 0; t < tris.length; t += 3) {
      const n = Math.floor(A[t / 3] / (s * s));
      if (n < 1) continue;
      const a = tris[t] * 3, b = tris[t + 1] * 3, c = tris[t + 2] * 3;
      for (let k = 0; k < n; k++) {
        let u = rnd(), v = rnd();
        if (u + v > 1) { u = 1 - u; v = 1 - v; }
        for (let d = 0; d < 3; d++) out.push((pos[a + d] + u * (pos[b + d] - pos[a + d]) + v * (pos[c + d] - pos[a + d])) * scale);
        if (cols) { color(t / 3, u, v, tmp); cols.push(tmp[0], tmp[1], tmp[2]); }
      }
    }
  }
  return { p: Float32Array.from(out), c: cols ? Uint8Array.from(cols) : null };
}

// Largest group of 25 mm voxels that touch (26-neighbours): the person, without the walls or furniture.
function largestBlob(cl, cell = 25) {
  const p = cl.p;
  const key = (x, y, z) => `${x},${y},${z}`;
  const vox = new Map();
  const vi = new Int32Array(p.length / 3);
  for (let i = 0, n = 0; i < p.length; i += 3, n++) {
    const k = key(Math.floor(p[i] / cell), Math.floor(p[i + 1] / cell), Math.floor(p[i + 2] / cell));
    if (!vox.has(k)) vox.set(k, vox.size);
    vi[n] = vox.get(k);
  }
  const coords = [...vox.keys()].map((k) => k.split(',').map(Number));
  const parent = Int32Array.from(coords, (_, i) => i);
  const find = (a) => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; };
  coords.forEach(([x, y, z], i) => {
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
      const j = vox.get(key(x + dx, y + dy, z + dz));
      if (j != null) { const a = find(i), b = find(j); if (a !== b) parent[a] = b; }
    }
  });
  // the tallest group, then the biggest (a person is the tallest thing left once the floor is gone)
  const groups = new Map();
  coords.forEach(([, y], i) => {
    const r = find(i);
    const g = groups.get(r) || { n: 0, y0: Infinity, y1: -Infinity };
    g.n++; g.y0 = Math.min(g.y0, y); g.y1 = Math.max(g.y1, y);
    groups.set(r, g);
  });
  let best = null, bestScore = -1;
  for (const [r, g] of groups) {
    const score = (g.y1 - g.y0) * 1000 + g.n;
    if (score > bestScore) { bestScore = score; best = r; }
  }
  return keepCloud(cl, (n) => find(vi[n]) === best);
}

function hull2(pts) {   // pts: [[a, b], ...] -> convex hull, counter-clockwise (monotone chain)
  const P = pts.slice().sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  if (P.length < 3) return P;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [], upper = [];
  for (const p of P) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop(); lower.push(p); }
  for (let i = P.length - 1; i >= 0; i--) {
    const p = P[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}
const perimeter = (h) => h.reduce((s, p, i) => s + Math.hypot(p[0] - h[(i + 1) % h.length][0], p[1] - h[(i + 1) % h.length][1]), 0);
const hullArea = (h) => Math.abs(h.reduce((s, p, i) => s + p[0] * h[(i + 1) % h.length][1] - h[(i + 1) % h.length][0] * p[1], 0)) / 2;

/**
 * Turn a parsed file into the canonical cloud: mm, floor at y = 0, facing +z, x = the person's left, feet centred.
 * Colours (if the file has them, decodeTextures() first for textures) come along point for point.
 * @returns {{ points: Float32Array, colors: Uint8Array | null, info: { units, upAxis, floorRemoved, clutterRemoved,
 *   height, hasColor, notes: string[] } }}
 */
export function prepareScan(parsed) {
  const { positions } = parsed;
  if (!positions || positions.length < 3000) throw new ScanError('The scan has too few points to measure a body.');
  // units: a standing person is 1.2-2.2 m tall
  const b0 = bbox(positions);
  const big = Math.max(...b0.size);
  const scale = big < 5 ? 1000 : big < 400 ? 10 : 1;
  const units = { 1000: 'metres', 10: 'centimetres', 1: 'millimetres' }[scale];
  let cl = thinCloud(surfacePoints(parsed, scale), 5);
  let p = cl.p;
  const notes = [];
  // the affine map from the file's coordinates to the canonical ones, built up step by step (frame in the result)
  let FM = [scale, 0, 0, 0, scale, 0, 0, 0, scale], Ft = [0, 0, 0];
  const frameRot = (R) => {   // canonical <- R · current
    const M = new Array(9);
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) M[r * 3 + c] = R[r * 3] * FM[c] + R[r * 3 + 1] * FM[3 + c] + R[r * 3 + 2] * FM[6 + c];
    Ft = [0, 1, 2].map((r) => R[r * 3] * Ft[0] + R[r * 3 + 1] * Ft[1] + R[r * 3 + 2] * Ft[2]);
    FM = M;
  };
  const frameMove = (dx, dy, dz) => { Ft = [Ft[0] + dx, Ft[1] + dy, Ft[2] + dz]; };

  // up: the axis of the biggest extent (the scanning apps keep gravity on one axis)
  const b1 = bbox(p);
  const order = [0, 1, 2].sort((a, c) => b1.size[c] - b1.size[a]);
  // A scan that includes a lot of floor can be wider than tall: prefer Y, then Z, if they're at least 1.2 m.
  const up = [1, 2, 0].find((k) => b1.size[k] >= 1200 && b1.size[k] >= 0.5 * b1.size[order[0]]) ?? order[0];
  // which end is the floor: the end slab (bottom 4 %) with the bigger footprint (feet + floor vs the top of a head)
  const footprint = (sign) => {
    const [a, c] = [0, 1, 2].filter((k) => k !== up);
    const lo = b1.lo[up], hi = b1.hi[up], span = hi - lo;
    const pts = [];
    for (let i = 0; i < p.length; i += 3) {
      const v = p[i + up];
      if (sign > 0 ? v < lo + 0.04 * span : v > hi - 0.04 * span) pts.push([p[i + a], p[i + c]]);
    }
    return pts.length < 3 ? 0 : hullArea(hull2(pts));
  };
  const upSign = footprint(1) >= footprint(-1) ? 1 : -1;   // floor at the low end -> up is +axis
  // rotate so that up = +y (other two axes keep their order, so the rotation stays proper)
  const U = [0, 0, 0]; U[up] = upSign;
  const A = [0, 0, 0]; A[(up + 1) % 3] = 1;          // some horizontal axis
  // B = A × U, so the rows (A, U, B) form a proper rotation (determinant +1: no mirroring of left and right)
  const B = [A[1] * U[2] - A[2] * U[1], A[2] * U[0] - A[0] * U[2], A[0] * U[1] - A[1] * U[0]];
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i], y = p[i + 1], z = p[i + 2];
    p[i] = A[0] * x + A[1] * y + A[2] * z;
    p[i + 1] = U[0] * x + U[1] * y + U[2] * z;
    p[i + 2] = B[0] * x + B[1] * y + B[2] * z;
  }
  frameRot([...A, ...U, ...B]);

  // floor: a thin, dense layer near the bottom that is wider than the feet
  const b2 = bbox(p);
  const hist = new Map();
  for (let i = 1; i < p.length; i += 3) {
    const k = Math.floor((p[i] - b2.lo[1]) / 10);
    if (k < 60) hist.set(k, (hist.get(k) || 0) + 1);
  }
  let floorY = b2.lo[1];
  let floorRemoved = false;
  const peak = [...hist.entries()].sort((a, c) => c[1] - a[1])[0];
  if (peak) {
    const y0 = b2.lo[1] + peak[0] * 10;
    const layer = [], above = [];
    for (let i = 0; i < p.length; i += 3) {
      if (p[i + 1] >= y0 - 10 && p[i + 1] <= y0 + 20) layer.push([p[i], p[i + 2]]);
      else if (p[i + 1] > y0 + 120 && p[i + 1] < y0 + 300) above.push([p[i], p[i + 2]]);
    }
    const la = layer.length > 2 ? hullArea(hull2(layer)) : 0, aa = above.length > 2 ? hullArea(hull2(above)) : 1;
    if (la > 3 * aa && la > 250000) {   // wider than a pair of feet: it's the floor
      // the floor's top: the 90th percentile height of that layer's points
      const ys = [];
      for (let i = 1; i < p.length; i += 3) if (p[i] >= y0 - 10 && p[i] <= y0 + 20) ys.push(p[i]);
      ys.sort((a, c) => a - c);
      floorY = ys[Math.floor(ys.length * 0.9)] + 6;
      floorRemoved = true;
    }
  }
  cl = keepCloud(cl, (i) => p[i * 3 + 1] > floorY);
  p = cl.p;
  for (let i = 1; i < p.length; i += 3) p[i] -= floorY;
  frameMove(0, -floorY, 0);
  if (!floorRemoved) {
    // no floor in the scan: the lowest points are the soles
    const b = bbox(p);
    for (let i = 1; i < p.length; i += 3) p[i] -= b.lo[1];
    frameMove(0, -b.lo[1], 0);
    notes.push('No floor in the scan: the soles of the feet are taken as the floor.');
  }
  const before = p.length;
  cl = largestBlob(cl);
  p = cl.p;
  const clutterRemoved = before - p.length > 0.02 * before;
  if (clutterRemoved) notes.push('Removed things around you (furniture, walls) that weren\'t touching your body.');

  // facing: the shoulder line is the long axis of the upper body's footprint; the toes point forward
  const b3 = bbox(p);
  const H0 = b3.hi[1];
  if (H0 < 1100 || H0 > 2300) throw new ScanError(`The scan is ${Math.round(H0)} mm tall after cleaning; it should be a whole standing person.`);
  let sxx = 0, szz = 0, sxz = 0, mx = 0, mz = 0, n = 0;
  for (let i = 0; i < p.length; i += 3) if (p[i + 1] > 0.55 * H0 && p[i + 1] < 0.8 * H0) { mx += p[i]; mz += p[i + 2]; n++; }
  mx /= n; mz /= n;
  for (let i = 0; i < p.length; i += 3) {
    if (p[i + 1] > 0.55 * H0 && p[i + 1] < 0.8 * H0) {
      const dx = p[i] - mx, dz = p[i + 2] - mz;
      sxx += dx * dx; szz += dz * dz; sxz += dx * dz;
    }
  }
  const th = 0.5 * Math.atan2(2 * sxz, sxx - szz);   // major axis angle in the x-z plane
  let L = [Math.cos(th), Math.sin(th)];              // lateral
  let F = [-L[1], L[0]];                             // forward candidate
  // toes: the foot slab's centre sits ahead of the shins' centre
  const along = (y0, y1, dir) => {
    let s = 0, c = 0;
    for (let i = 0; i < p.length; i += 3) if (p[i + 1] >= y0 && p[i + 1] < y1) { s += p[i] * dir[0] + p[i + 2] * dir[1]; c++; }
    return c ? s / c : 0;
  };
  if (along(0, 35, F) < along(0.1 * H0, 0.18 * H0, F)) F = [-F[0], -F[1]];
  // x = left = up × forward. With y up and forward (F0, 0, F1): up × fwd = (1*F1 - 0, 0, 0 - 1*F0) = (F1, 0, -F0)
  L = [F[1], -F[0]];
  // centre on the feet
  let cx = 0, cz = 0, cn = 0;
  for (let i = 0; i < p.length; i += 3) if (p[i + 1] < 120) { cx += p[i]; cz += p[i + 2]; cn++; }
  cx /= cn || 1; cz /= cn || 1;
  for (let i = 0; i < p.length; i += 3) {
    const dx = p[i] - cx, dz = p[i + 2] - cz;
    p[i] = dx * L[0] + dz * L[1];
    p[i + 2] = dx * F[0] + dz * F[1];
  }
  frameMove(-cx, 0, -cz);
  frameRot([L[0], 0, L[1], 0, 1, 0, F[0], 0, F[1]]);
  // heel-to-toe centre at z = 0
  const feet = [];
  for (let i = 0; i < p.length; i += 3) if (p[i + 1] < 40) feet.push(p[i + 2]);
  if (feet.length) {
    feet.sort((a, c) => a - c);
    const mid = (feet[Math.floor(feet.length * 0.01)] + feet[Math.floor(feet.length * 0.99)]) / 2;
    for (let i = 2; i < p.length; i += 3) p[i] -= mid;
    frameMove(0, 0, -mid);
  }
  if (!cl.c) notes.push('This scan has no colours, so the check view shows points only.');
  return { points: p, colors: cl.c, frame: { M: FM, t: Ft },
    info: { units, upAxis: 'xyz'[up], floorRemoved, clutterRemoved, height: Math.round(H0), hasColor: !!cl.c, notes } };
}

// ---------------------------------------------------------------------------------------------------------------
// Slices and landmarks
// ---------------------------------------------------------------------------------------------------------------

// Points sorted by height, for fast slab queries.
export function indexPoints(points) {
  const n = points.length / 3;
  const order = Uint32Array.from({ length: n }, (_, i) => i);
  order.sort((a, b) => points[a * 3 + 1] - points[b * 3 + 1]);
  const ys = Float32Array.from(order, (i) => points[i * 3 + 1]);
  return { points, order, ys };
}
function lowerBound(ys, v) { let lo = 0, hi = ys.length; while (lo < hi) { const m = (lo + hi) >> 1; if (ys[m] < v) lo = m + 1; else hi = m; } return lo; }
// [[x, y, z], ...] with y0 <= y < y1, optionally filtered
function slab(ix, y0, y1, keep = null) {
  const out = [];
  for (let k = lowerBound(ix.ys, y0); k < ix.ys.length && ix.ys[k] < y1; k++) {
    const i = ix.order[k] * 3;
    const q = [ix.points[i], ix.points[i + 1], ix.points[i + 2]];
    if (!keep || keep(q)) out.push(q);
  }
  return out;
}
const pct = (arr, f) => { if (!arr.length) return NaN; const s = arr.slice().sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(f * s.length))]; };
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// Radius equivalent of a horizontal cross-section (girth / 2π, girth = convex hull perimeter).
function sectionRadius(pts) { return pts.length < 8 ? NaN : perimeter(hull2(pts)) / (2 * Math.PI); }

// One leg's horizontal section at height y (x on that side of the midline, legs only).
function legSection(ix, y, side, H) {
  return slab(ix, y - 6, y + 6, (q) => q[0] * side > 0 && Math.abs(q[0]) < 0.14 * H).map((q) => [q[0], q[2]]);
}

/** Find the landmarks of a prepared (canonical) cloud. Returns points [x, y, z] in mm. */
export function findLandmarks(points) {
  const ix = indexPoints(points);
  // top of the head: the highest point that has at least 4 others within 10 mm below it (stray points don't count)
  let H = ix.ys[ix.ys.length - 1];
  for (let k = ix.ys.length - 1; k > ix.ys.length - 400 && k > 4; k--) {
    if (ix.ys[k] - ix.ys[k - 4] < 10) { H = ix.ys[k]; break; }
  }
  const topPts = slab(ix, H - 30, H + 1);
  const top = [avg(topPts, 0), H, avg(topPts, 2)];

  // crotch: up from the knees, the first slab with points in the middle (|x| < 12 mm)
  let crotchY = 0.47 * H;
  for (let y = 0.33 * H; y < 0.58 * H; y += 4) {
    const s = slab(ix, y - 3, y + 3, (q) => Math.abs(q[0]) < 0.12 * H);
    const mid = s.filter((q) => Math.abs(q[0]) < 12).length;
    if (s.length > 20 && mid >= Math.max(3, 0.01 * s.length)) { crotchY = y; break; }
  }
  const crotchPts = slab(ix, crotchY - 4, crotchY + 8, (q) => Math.abs(q[0]) < 25);
  const crotch = [0, crotchY, crotchPts.length ? avg(crotchPts, 2) : 0];

  // acromion: bend in the top edge of the front silhouette, each side
  const acromion = (side) => {
    const prof = [];
    for (let x = 0.05 * H; x <= 0.3 * H; x += 6) {
      const ys = slab(ix, 0.55 * H, 0.9 * H, (q) => Math.abs(q[0] * side - x) < 4).map((q) => q[1]);
      if (ys.length) prof.push([x, pct(ys, 0.98)]);
    }
    let best = null, bestErr = Infinity;
    for (let b = 3; b < prof.length - 3; b++) {
      const e = lineErr(prof.slice(0, b + 1)) + lineErr(prof.slice(b));
      if (e < bestErr) { bestErr = e; best = prof[b]; }
    }
    // the silhouette bends at the outside of the shoulder muscle; the bony tip (what "shoulder width" is measured
    // between) sits about 20 mm further in
    let [x, y] = best ? [best[0] - ACROMION_IN, best[1]] : [0.13 * H, 0.815 * H];
    const there = prof.filter(([px]) => Math.abs(px - x) <= 6).map(([, py]) => py);   // top of the silhouette there
    if (there.length) y = Math.max(...there);
    if (!(y > 0.74 * H && y < 0.88 * H && x > 0.09 * H && x < 0.2 * H)) { x = 0.13 * H; y = 0.815 * H; }
    const near = slab(ix, y - 25, y + 5, (q) => Math.abs(q[0] * side - x) < 15);
    return [side * x, y, near.length ? avg(near, 2) : 0];
  };
  const acromionL = acromion(1), acromionR = acromion(-1);

  // arm: the points lateral of the shoulder tip and below it; the hand end is the farthest one; the wrist is the
  // narrowest section in the last part of the arm
  const arm = (side, acr) => {
    const pts = slab(ix, 0.3 * H, acr[1], (q) => q[0] * side > Math.abs(acr[0]) + 30);
    if (pts.length < 50) return null;
    let far = pts[0], fd = -1;
    for (const q of pts) { const d = dist3(q, acr); if (d > fd) { fd = d; far = q; } }
    const dir = norm3(sub3(far, acr));
    // sections perpendicular to the arm, 10 mm apart, over the last 300 mm
    let best = null, br = Infinity;
    for (let t = fd - 260; t <= fd - 50; t += 10) {
      const sec = [];
      for (const q of pts) {
        const v = sub3(q, acr), a = dot3(v, dir);
        if (Math.abs(a - t) < 6) {
          const perp = sub3(v, scale3(dir, a));
          sec.push(perpCoords(perp, dir));
        }
      }
      const r = sectionRadius(sec);
      if (r < br) { br = r; best = t; }
    }
    const t = best ?? fd - 0.6 * ANTHRO_HAND * H;
    const wristPts = pts.filter((q) => Math.abs(dot3(sub3(q, acr), dir) - t) < 8);
    const wrist = wristPts.length ? [avg(wristPts, 0), avg(wristPts, 1), avg(wristPts, 2)] : add3(acr, scale3(dir, t));
    return { wrist, end: far };
  };
  const armL = arm(1, acromionL), armR = arm(-1, acromionR);

  // sternal notch: midline front profile between chest and neck
  const front = [];
  for (let y = 0.7 * H; y <= 0.9 * H; y += 5) {
    const s = slab(ix, y - 5, y + 5, (q) => Math.abs(q[0]) < 20);
    if (s.length >= 6) front.push([y, pct(s.map((q) => q[2]), 0.97)]);   // sparse slices can miss the front
  }
  let notchY = 0.818 * H, notchZ = 0;
  if (front.length > 6) {
    const chestZ = pct(front.filter(([y]) => y < 0.75 * H).map(([, z]) => z), 0.5);
    const neckZ = Math.min(...front.filter(([y]) => y > 0.8 * H && y < 0.88 * H).map(([, z]) => z));
    const lim = neckZ + 0.3 * (chestZ - neckZ);
    const hit = front.find(([y, z], i) => y > 0.76 * H && z <= lim && front[i + 1] && front[i + 1][1] <= lim);
    if (hit) { notchY = clamp(hit[0], 0.78 * H, 0.86 * H); notchZ = hit[1]; }
  }
  const notch = [0, notchY, notchZ];

  // knees and ankles: narrowest leg sections
  const leg = (side) => {
    const prof = [];
    for (let y = 0.04 * H; y < crotchY - 30; y += 8) prof.push([y, sectionRadius(legSection(ix, y, side, H))]);
    const at = (y0, y1, fn) => { const c = prof.filter(([y, r]) => y >= y0 && y <= y1 && Number.isFinite(r)); return c.length ? c.reduce((a, b) => (fn(b[1], a[1]) ? b : a)) : null; };
    const calf = at(0.15 * H, 0.25 * H, (a, b) => a > b);
    const knee = at(calf ? calf[0] + 0.03 * H : 0.24 * H, 0.33 * H, (a, b) => a < b);
    const ankle = at(0.035 * H, 0.09 * H, (a, b) => a < b);
    const ky = knee ? knee[0] : 0.285 * H, ay = ankle ? ankle[0] - 0.01 * H : 0.039 * H;
    const kp = legSection(ix, ky, side, H), ap = legSection(ix, ay, side, H);
    return { knee: [kp.length ? avg(kp, 0) : side * 0.05 * H, ky, kp.length ? avg(kp, 1) : 0],
             ankle: [ap.length ? avg(ap, 0) : side * 0.05 * H, ay, ap.length ? avg(ap, 1) : 0] };
  };
  const legL = leg(1), legR = leg(-1);

  // feet: heel and toe of the longer foot, from the slab touching the floor
  const feet = slab(ix, 0, 45);
  const foot = (side) => { const z = feet.filter((q) => q[0] * side > 0).map((q) => q[2]); return z.length ? [pct(z, 0.005), pct(z, 0.995)] : null; };
  const fl = foot(1), fr = foot(-1);
  const pick = !fr || (fl && fl[1] - fl[0] >= fr[1] - fr[0]) ? [1, fl] : [-1, fr];
  const fx = feet.filter((q) => q[0] * pick[0] > 0);
  const footX = fx.length ? avg(fx, 0) : pick[0] * 90;
  const heel = [footX, 15, pick[1] ? pick[1][0] : -0.05 * H], toe = [footX, 15, pick[1] ? pick[1][1] : 0.1 * H];

  const fallbackWrist = (acr, side) => [acr[0] + side * 0.17 * H, acr[1] - 0.26 * H, 0];
  return {
    top, crotch, notch, acromionL, acromionR,
    wristL: armL ? armL.wrist : fallbackWrist(acromionL, 1), wristR: armR ? armR.wrist : fallbackWrist(acromionR, -1),
    kneeL: legL.knee, kneeR: legR.knee, ankleL: legL.ankle, ankleR: legR.ankle, heel, toe,
  };
}

function lineErr(pts) {   // least-squares line through [x, y] points: sum of squared residuals
  const n = pts.length;
  if (n < 2) return 0;
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (const [x, y] of pts) { sx += x; sy += y; sxx += x * x; sxy += x * y; }
  const d = n * sxx - sx * sx || 1;
  const m = (n * sxy - sx * sy) / d, c = (sy - m * sx) / n;
  return pts.reduce((s, [x, y]) => s + (y - m * x - c) ** 2, 0);
}
const avg = (pts, k) => pts.reduce((s, q) => s + q[k], 0) / pts.length;
const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add3 = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale3 = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const norm3 = (a) => scale3(a, 1 / (Math.hypot(...a) || 1));
function perpCoords(v, dir) {   // 2D coords of v in a plane perpendicular to dir
  const ref = Math.abs(dir[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const e1 = norm3([dir[1] * ref[2] - dir[2] * ref[1], dir[2] * ref[0] - dir[0] * ref[2], dir[0] * ref[1] - dir[1] * ref[0]]);
  const e2 = [dir[1] * e1[2] - dir[2] * e1[1], dir[2] * e1[0] - dir[0] * e1[2], dir[0] * e1[1] - dir[1] * e1[0]];
  return [dot3(v, e1), dot3(v, e2)];
}

// ---------------------------------------------------------------------------------------------------------------
// Measurements
// ---------------------------------------------------------------------------------------------------------------

/**
 * Measurements from landmarks (which may have been moved by hand). Lengths in whole mm.
 * shape: factors (about 0.75-1.4) for the 3D rider's parts against SHAPE_REF scaled to this height.
 */
export function measureScan(points, lm, ix = indexPoints(points)) {
  const H = lm.top[1];
  const inseamScan = lm.crotch[1];
  const inseam = inseamScan + BOOK_INSEAM_ADD;
  const hand = ANTHRO_HAND * H;
  const armLen = (acr, wr) => dist3(acr, wr) + GRIP_FROM_WRIST * hand;
  const k = H / 1780;

  // girths
  const legR = (y) => (sectionRadius(legSection(ix, y, 1, H)) + sectionRadius(legSection(ix, y, -1, H))) / 2;
  const kneeY = (lm.kneeL[1] + lm.kneeR[1]) / 2, ankleY = (lm.ankleL[1] + lm.ankleR[1]) / 2;
  let calf = 0;
  for (let y = ankleY + 40; y < kneeY - 20; y += 10) calf = Math.max(calf, legR(y) || 0);
  const torsoBox = (y, halfW) => {
    const s = slab(ix, y - 8, y + 8, (q) => Math.abs(q[0]) < halfW);
    if (s.length < 10) return [NaN, NaN];
    const xs = s.map((q) => q[0]), zs = s.map((q) => q[2]);
    return [(pct(xs, 0.99) - pct(xs, 0.01)) / 2, (pct(zs, 0.99) - pct(zs, 0.01)) / 2];
  };
  const sw = Math.abs(lm.acromionL[0] - lm.acromionR[0]);
  const [chestW, chestD] = torsoBox(lm.notch[1] - 0.1 * H, 0.42 * sw);
  const [bellyW, bellyD] = torsoBox(0.6 * H, 0.42 * sw);
  const [pelvisW, pelvisD] = torsoBox(lm.crotch[1] + 0.07 * H, 0.5 * sw);
  const neck = sectionRadius(slab(ix, lm.notch[1] + 0.03 * H - 6, lm.notch[1] + 0.03 * H + 6, (q) => Math.abs(q[0]) < 0.08 * H).map((q) => [q[0], q[2]]));
  const [headW, headD] = torsoBox(H - 0.07 * H, 0.12 * H);
  const armSection = (acr, wr, f) => {   // radius at fraction f from the shoulder tip toward the wrist
    const dir = norm3(sub3(wr, acr)), L = dist3(acr, wr);
    const t = f * L, c = add3(acr, scale3(dir, t));
    const s = [];
    for (let k2 = lowerBound(ix.ys, c[1] - 60); k2 < ix.ys.length && ix.ys[k2] < c[1] + 60; k2++) {
      const i = ix.order[k2] * 3, q = [points[i], points[i + 1], points[i + 2]];
      const v = sub3(q, acr), a = dot3(v, dir);
      if (Math.abs(a - t) < 6) {
        const perp = sub3(v, scale3(dir, a));
        if (Math.hypot(...perp) < 90) s.push(perpCoords(perp, dir));
      }
    }
    return sectionRadius(s);
  };
  const both = (fn) => { const a = fn(lm.acromionL, lm.wristL), b = fn(lm.acromionR, lm.wristR); return Number.isFinite(a) && Number.isFinite(b) ? (a + b) / 2 : (Number.isFinite(a) ? a : b); };
  const upperArm = both((a, w) => armSection(a, w, 0.35));
  const forearm = both((a, w) => Math.max(armSection(a, w, 0.62) || 0, armSection(a, w, 0.68) || 0));
  const girth = {
    thigh: legR(lm.crotch[1] - 40), shank: calf, upperArm, forearm, neck,
    chestW, chestD, bellyW, bellyD, pelvisW, pelvisD, headW, headD,
  };
  const shape = {};
  for (const [part, r] of Object.entries(girth)) {
    shape[part] = Number.isFinite(r) && r > 0 ? round2(clamp(r / (SHAPE_REF[part] * k), 0.75, 1.4)) : 1;
  }
  const R = Math.round;
  return {
    height: R(H),
    inseamScan: R(inseamScan),
    inseam: R(inseam),
    torso: R(lm.notch[1] - inseam),
    arm: R((armLen(lm.acromionL, lm.wristL) + armLen(lm.acromionR, lm.wristR)) / 2),
    shoulder_width: R(sw),
    foot_length: R(lm.toe[2] - lm.heel[2]),
    knee_height: R(kneeY),
    ankle_height: R(ankleY),
    shape,
    girth: Object.fromEntries(Object.entries(girth).map(([key, v]) => [key, Number.isFinite(v) ? R(v) : null])),
  };
}
const round2 = (v) => Math.round(v * 100) / 100;

// ---------------------------------------------------------------------------------------------------------------
// Storage: points as Int16 mm (±32 m is plenty), colours as RGB bytes, both base64
// ---------------------------------------------------------------------------------------------------------------

function toB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function fromB64(b64) {
  const s = atob(b64);
  const bytes = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
  return bytes;
}
export const packPoints = (points) => toB64(new Uint8Array(Int16Array.from(points, (v) => Math.round(v)).buffer));
export const unpackPoints = (b64) => Float32Array.from(new Int16Array(fromB64(b64).buffer));
export const packColors = (colors) => toB64(colors);
export const unpackColors = (b64) => fromB64(b64);

// Stored scans keep one point every 6 mm: enough for the measurements and a photo-like check view (~70k points).
export const STORE_CELL = 6;

/**
 * The whole pipeline: files -> { points, colors, landmarks, measurements, info }.
 * files: [{ name, buffer }] (an OBJ can come with its .mtl and image), or (buffer, name) for one file.
 * Textures need decodeTextures (browser); without it (or when it fails) the scan has vertex colours or none.
 */
export async function processScan(files, name = '') {
  const parsed = parseScan(files, name);
  const texNotes = parsed.textures.length && typeof createImageBitmap === 'function' ? await decodeTextures(parsed) : [];
  return finishScan(parsed, texNotes);
}
export function finishScan(parsed, extraNotes = []) {
  const { points, colors, info, frame } = prepareScan(parsed);
  info.notes.unshift(...extraNotes);
  const lm = findLandmarks(points);
  const stored = thinCloud({ p: points, c: colors }, STORE_CELL);
  return { points: stored.p, colors: stored.c, landmarks: lm, measurements: measureScan(stored.p, lm), info, frame };
}
