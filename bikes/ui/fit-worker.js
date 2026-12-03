// Runs fit.js recommend() off the main thread: ranking every model and size takes ~150 ms, which would stall
// typing in the Fit tab. Messages in: { models } once, then { id, body, style }. Out: { id, result } or { id, error }.
// ui/fit.js falls back to running recommend() on the main thread (after a pause in typing) if workers fail.
import { recommend } from '../fit.js';

let models = [];
self.onmessage = (e) => {
  const d = e.data;
  if (d.models) { models = d.models; return; }
  try {
    const r = recommend(models, d.body, d.style);
    // target.body carries the completed body (with seg); everything here is plain data, so it clones fine.
    self.postMessage({ id: d.id, result: { target: r.target, ranked: r.ranked, best: r.best } });
  } catch (err) {
    self.postMessage({ id: d.id, error: String(err.message ?? err) });
  }
};
