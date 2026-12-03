// Processes a body scan off the main thread (static/scan.js), so the page stays responsive. Textures are decoded
// here too (createImageBitmap + OffscreenCanvas work in workers).
// In: { files: [{ name, buffer }] } or { sample: opts }. Out: { points, colors, landmarks, measurements, info } or { error }.
import { processScan, finishScan, ScanError } from '../scan.js';
import { sampleBody } from '../scan-sample.js';

self.onmessage = async (e) => {
  try {
    const r = e.data.sample ? finishScan({ ...sampleBody(e.data.sample), cornerUV: null, triTex: null, textures: [] })
                            : await processScan(e.data.files);
    self.postMessage(r, [r.points.buffer, ...(r.colors ? [r.colors.buffer] : [])]);
  } catch (err) {
    self.postMessage({ error: err instanceof ScanError ? err.message : `Couldn't read the scan: ${err.message}` });
  }
};
