// The panel header (model, sizes), the compare bar over the 3D view, and the Frame tab (geometry readout, all sizes, source, model check).
import { framePoints } from '../frame.js';
import { state } from './state.js';
import { ROWS, rowFor, fmt, val, isDerived, DERIVED_TIP, esc, CATEGORY_NAME } from './data.js';
import { summary } from './compare.js';

const $ = (s) => document.querySelector(s);

export const derivedMark = (m, k) => (isDerived(m, k) ? `<abbr class="derived" title="${DERIVED_TIP}" aria-label="${DERIVED_TIP}">c</abbr>` : '');
export const sizeLabel = (m, i) => (/^\d/.test(m.sizes[i]) ? m.sizes[i] : `size ${m.sizes[i]}`);

export function renderHeader(handlers) {
  const m = state.model, i = state.size, c = state.compare;
  $('#brand').textContent = m.brand;
  $('#model-name').textContent = m.model;
  const wheel = m.wheel ? `${m.wheel.size} wheels, ${m.wheel.tire_mm} mm tires` : '';
  $('#model-meta').textContent = [CATEGORY_NAME[m.category] ?? m.category, m.year, wheel].filter(Boolean).join(', ');
  const sizes = $('#sizes');
  if (sizes.dataset.model !== m.id) {
    sizes.dataset.model = m.id;
    sizes.style.setProperty('--n', m.sizes.length <= 8 ? m.sizes.length : 6);
    sizes.innerHTML = m.sizes.map((s, j) => `<button type="button" data-i="${j}">${esc(s)}</button>`).join('');
    sizes.onclick = (e) => { const b = e.target.closest('button'); if (b) handlers.size(+b.dataset.i); };
  }
  sizes.querySelectorAll('button').forEach((b, j) => b.setAttribute('aria-pressed', j === i));

  renderCompareBar(handlers);
}

// The bar over the 3D view: which frame is orange, which is blue, and what to do about it. Always visible, on every tab.
function renderCompareBar(handlers) {
  const m = state.model, i = state.size, c = state.compare;
  const bar = $('#cmpbar');
  const on = c && !(c.model === m && c.size === i);
  const name = (mm, j) => `<span class="cb-name">${esc(mm.brand)} <b>${esc(mm.model)}</b> ${esc(sizeLabel(mm, j))}</span>`;
  bar.classList.toggle('on', !!on);
  bar.innerHTML = on
    ? `<div class="cb-row">
        <span class="cb-bike"><i class="swatch frame"></i>${name(m, i)}</span>
        <span class="cb-vs">compared with</span>
        <span class="cb-bike"><i class="swatch ghost"></i>${name(c.model, c.size)}</span>
      </div>
      <p class="cb-sum">${esc(summary(m, i, c))}</p>
      <div class="cb-acts">
        <button type="button" data-act="swap" title="Make the blue frame the main one">Swap</button>
        <button type="button" data-act="pick">Change</button>
        <button type="button" data-act="map">See both on the map</button>
        <button type="button" data-act="clear">Stop comparing</button>
      </div>`
    : `<div class="cb-row"><span class="cb-bike"><i class="swatch frame"></i>${name(m, i)}</span></div>
      <div class="cb-acts">
        <button type="button" data-act="pick">Compare with another frame</button>
        <button type="button" data-act="map">Find similar frames</button>
      </div>`;
  bar.onclick = (e) => { const a = e.target.closest('[data-act]')?.dataset.act; if (a) handlers[a](); };
}

export function renderFrame() {
  const m = state.model, i = state.size;
  document.querySelector('.derived-key').hidden = !(m.derived ?? []).length;

  const P = framePoints(rowFor(m, i));
  const both = !isDerived(m, 'wheelbase') && !isDerived(m, 'front_center');
  $('#check').textContent = both
    ? `Model check: the 3D frame's wheelbase is ${Math.round(P.wheelbase)} mm and front center ${Math.round(P.frontCenter)} mm, `
      + `against ${val(m, 'wheelbase', i)} and ${val(m, 'front_center', i)} on the chart.`
    : `The chart has no ${isDerived(m, 'wheelbase') ? 'wheelbase' : 'front center'}, so the 3D frame can't be checked against it; `
      + 'the value shown is computed from stack, reach and the angles.';

  // every size side by side; the one on the bike is tinted, and clicking a column header shows that size
  const head = '<tr><th></th>' + m.sizes.map((s, j) => `<th class="${j === i ? 'on' : ''}"><button type="button" class="col" data-size="${j}"
    aria-pressed="${j === i}" title="Show size ${esc(s)}">${esc(s)}</button></th>`).join('') + '</tr>';
  const rows = ROWS.filter(([k]) => m.geometry[k]).map(([k, name]) => `<tr data-k="${k}" class="${k === state.hot ? 'hot' : ''}"><th>${name}${derivedMark(m, k)}</th>`
    + m.geometry[k].map((x, j) => `<td class="${j === i ? 'on' : ''}${isDerived(m, k) ? ' dv' : ''}">${fmt(k, x)}</td>`).join('') + '</tr>').join('');
  $('#all-sizes').innerHTML = `<thead>${head}</thead><tbody>${rows}</tbody>`;
  const link = m.source_url ? ` <a href="${esc(m.source_url)}" target="_blank" rel="noopener">Link</a>.` : '';
  const kind = (CATEGORY_NAME[m.category] ?? 'road').toLowerCase();
  $('#source').innerHTML = `Source: ${esc(m.source)}${m.read ? `, read ${esc(m.read)}` : ''}.${link}`
    + `<br>Tube shapes, where the seat stays meet the seat tube and rim depth are drawn to look like a typical ${esc(kind)} frame;`
    + ' every point the chart gives (bottom bracket, head tube, axles, seat tube line, wheel and tire size) is exact.';

  const s = m.sizes;
  $('#play').textContent = state.playing ? 'Stop' : `Play ${s[0]} to ${s[s.length - 1]}`;
  $('#play').setAttribute('aria-pressed', !!state.playing);
}
