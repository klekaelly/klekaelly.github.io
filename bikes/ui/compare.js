// The Compare tab: pick any model + size to draw in blue over this one; a table of both frames and their differences.
import { state } from './state.js';
import { ROWS, fmt, fmtDelta, val, esc, title, nearestSize, isDerived } from './data.js';
import { derivedMark } from './panel.js';
import { openPicker } from './picker.js';

const $ = (s) => document.querySelector(s);
let setCompare = () => {};

export function initCompare(set) {
  setCompare = set;
  $('#cmp-same').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const i = +b.dataset.i, c = state.compare;
    setCompare(c && c.model === state.model && c.size === i ? null : { model: state.model, size: i });
  });
  $('#cmp-other-sizes').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (b && state.compare) setCompare({ model: state.compare.model, size: +b.dataset.i });
  });
  $('#cmp-pick').onclick = () => openPicker({ purpose: 'compare', onPick: (m) => setCompare({ model: m, size: closestTo(m) }) });
}

// The size of model m closest to the frame shown now, by stack and reach.
export const closestTo = (m) => nearestSize(m, val(state.model, 'stack', state.size), val(state.model, 'reach', state.size));

// One plain sentence about where the blue frame's handlebar end sits compared with this one: the thing riders feel.
export function summary(m, i, c) {
  const ds = val(c.model, 'stack', c.size) - val(m, 'stack', i);
  const dr = val(c.model, 'reach', c.size) - val(m, 'reach', i);
  const part = (d, more, less) => (Math.abs(d) < 1 ? null : `${Math.abs(Math.round(d))} mm ${d > 0 ? more : less}`);
  const bits = [part(ds, 'higher', 'lower'), part(dr, 'further forward', 'closer to the saddle')].filter(Boolean);
  return bits.length ? `The blue frame's head tube top sits ${bits.join(' and ')}. With the same stem, your bars move the same way.`
                     : 'Both put the top of the head tube in the same place (same stack and reach).';
}

export function renderCompare() {
  const m = state.model, i = state.size, c = state.compare;
  const same = $('#cmp-same');
  same.style.setProperty('--n', m.sizes.length <= 8 ? m.sizes.length : 6);
  same.innerHTML = m.sizes.map((s, j) => `<button type="button" data-i="${j}" ${j === i ? 'disabled title="This is the size shown"' : ''}
    aria-pressed="${!!c && c.model === m && c.size === j}">${esc(s)}</button>`).join('');

  const other = c && c.model !== m;
  $('#cmp-pick').innerHTML = other
    ? `<span><span class="swatch ghost"></span> ${esc(title(c.model))}</span><span class="muted">Change</span>`
    : 'Choose a model to compare';
  const os = $('#cmp-other-sizes');
  os.hidden = !other;
  if (other) {
    os.style.setProperty('--n', c.model.sizes.length <= 8 ? c.model.sizes.length : 6);
    os.innerHTML = c.model.sizes.map((s, j) => `<button type="button" data-i="${j}" aria-pressed="${c.size === j}">${esc(s)}</button>`).join('');
    const best = closestTo(c.model);
    $('#cmp-hint').textContent = best === c.size
      ? `Size ${c.model.sizes[best]} is the ${title(c.model)} closest to your ${m.sizes[i]} by stack and reach.`
      : `Closest by stack and reach would be size ${c.model.sizes[best]}.`;
  } else $('#cmp-hint').textContent = '';

  const wrap = $('#cmp-table-wrap');
  if (!c || (c.model === m && c.size === i)) {
    wrap.innerHTML = '<p class="note">Nothing to compare yet. Pick a size above, or another model.</p>';
    return;
  }
  const rows = ROWS.filter(([k]) => m.geometry[k] || c.model.geometry[k]).map(([k, name]) => {
    const a = val(m, k, i), b = val(c.model, k, c.size);
    return `<tr data-k="${k}" class="${k === state.hot ? 'hot' : ''}"><th>${name}</th>`
      + `<td class="${isDerived(m, k) ? 'dv' : ''}">${fmt(k, a)}${derivedMark(m, k)}</td>`
      + `<td class="${isDerived(c.model, k) ? 'dv' : ''}">${fmt(k, b)}${derivedMark(c.model, k)}</td>`
      + `<td>${a != null && b != null ? fmtDelta(k, a - b) : ''}</td></tr>`;
  }).join('');
  const anyDerived = (m.derived ?? []).length || (c.model.derived ?? []).length;
  const nameA = `${title(m)}, size ${m.sizes[i]}`;
  const nameB = `${title(c.model)}, size ${c.model.sizes[c.size]}`;
  wrap.innerHTML = `<h3>Side by side</h3><p class="note summary">${esc(summary(m, i, c))}</p>
    <p class="cmp-key"><span><span class="swatch frame"></span>This: ${esc(nameA)}</span>
      <span><span class="swatch ghost"></span>Compared: ${esc(nameB)}</span></p>
    <table class="cmp"><thead><tr><th></th><th><i class="swatch frame"></i> This</th><th><i class="swatch ghost"></i> Compared</th><th>Difference</th></tr></thead><tbody>${rows}</tbody></table>
    <p class="note">Difference is this frame minus the compared one.${anyDerived
      ? ` <abbr class="derived" title="Computed from the other numbers, not on the brand's chart">c</abbr> computed from the other numbers, not on the brand's chart.` : ''}</p>`;
}
