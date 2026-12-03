// Model picker: a search box, category chips and a list grouped by brand. Used both to change the bike shown and
// to choose a model to compare with. Keyboard: type to filter, ↑ ↓ to move, Enter to pick, Esc to close.
import { state, emit } from './state.js';
import { db, CATEGORIES, CATEGORY_NAME, esc } from './data.js';

const $ = (s) => document.querySelector(s);
let opts = null;       // { purpose: 'show' | 'compare', onPick(model) }
let items = [];        // models currently listed, in order
let active = 0;
let returnFocus = null;

export const inCategories = (m) => !state.categories.size || state.categories.has(m.category);

export function renderCategoryChips(el, counts = true) {
  const n = (c) => db.models.filter((m) => m.category === c).length;
  el.innerHTML = `<button type="button" class="chip" data-cat="" aria-pressed="${!state.categories.size}">All</button>`
    + CATEGORIES.filter(([c]) => n(c)).map(([c, name]) => `<button type="button" class="chip" data-cat="${c}"
      aria-pressed="${state.categories.has(c)}">${name}${counts ? ` <span class="ct">${n(c)}</span>` : ''}</button>`).join('');
}
export function toggleCategory(c) {
  if (!c) state.categories.clear();
  else if (state.categories.has(c)) state.categories.delete(c);
  else state.categories.add(c);
  emit('change', 'filter');
}

function words(q) { return q.toLowerCase().split(/\s+/).filter(Boolean); }
function hay(m) { return `${m.brand} ${m.model} ${CATEGORY_NAME[m.category] ?? m.category} ${m.year ?? ''}`.toLowerCase(); }
function highlight(text, ws) {
  let html = esc(text);
  for (const w of ws) html = html.replace(new RegExp(`(${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'ig'), '<mark>$1</mark>');
  return html;
}
const sizeRange = (m) => (m.sizes.length > 1 ? `${m.sizes[0]}–${m.sizes[m.sizes.length - 1]}` : m.sizes[0]);

function renderList() {
  const ws = words($('#picker-q').value);
  items = db.models.filter((m) => inCategories(m) && ws.every((w) => hay(m).includes(w)));
  const selected = opts.purpose === 'compare' ? state.compare?.model : state.model;
  let html = '', brand = null;
  items.forEach((m, i) => {
    if (m.brand !== brand) { brand = m.brand; html += `<div class="grp" role="presentation">${highlight(brand, ws)}</div>`; }
    html += `<div class="opt${i === active ? ' active' : ''}" role="option" id="opt-${i}" data-i="${i}"
      aria-selected="${m === selected}"><span class="n">${highlight(m.model, ws)}</span>
      <span class="c">${CATEGORY_NAME[m.category] ?? m.category}</span>
      <span class="s">${[m.year, `sizes ${esc(sizeRange(m))}`, m.wheel?.size === '650b' ? '650b wheels' : ''].filter(Boolean).join(', ')}</span></div>`;
  });
  $('#picker-list').innerHTML = html || `<p class="note">No model matches “${esc($('#picker-q').value)}”${state.categories.size ? ' in the chosen categories. Try All.' : '.'}</p>`;
  $('#picker-q').setAttribute('aria-activedescendant', items.length ? `opt-${active}` : '');
  const shown = items.length === db.models.length ? `${db.models.length} models` : `${items.length} of ${db.models.length} models`;
  $('#picker-foot').textContent = `${shown}. ↑ ↓ to move, Enter to pick, Esc to close.`;
  renderCategoryChips($('#picker-cats'));
}

function setActive(i, scroll = true) {
  if (!items.length) return;
  active = Math.max(0, Math.min(items.length - 1, i));
  $('#picker-list .opt.active')?.classList.remove('active');
  const el = $(`#opt-${active}`);
  el?.classList.add('active');
  if (scroll) el?.scrollIntoView({ block: 'nearest' });
  $('#picker-q').setAttribute('aria-activedescendant', `opt-${active}`);
}

function pick(i) {
  const m = items[i];
  if (!m) return;
  const cb = opts.onPick;
  closePicker();
  cb(m);
}

export function openPicker(o) {
  opts = o;
  returnFocus = document.activeElement;
  $('#picker-title').textContent = o.purpose === 'compare' ? 'Compare with a model' : 'Pick a model';
  $('#picker-q').value = '';
  $('#picker').hidden = false;
  const selected = o.purpose === 'compare' ? state.compare?.model : state.model;
  active = 0;
  renderList();
  const i = items.indexOf(selected);
  if (i >= 0) setActive(i);
  $('#picker-q').focus();
}

export function closePicker() {
  if ($('#picker').hidden) return;
  $('#picker').hidden = true;
  opts = null;
  returnFocus?.focus?.();
}
export const pickerOpen = () => !$('#picker').hidden;

export function initPicker() {
  $('#picker-q').addEventListener('input', () => { active = 0; renderList(); $('#picker-list').scrollTop = 0; });
  $('#picker-q').addEventListener('keydown', (e) => {
    const page = 8;
    if (e.key === 'ArrowDown') setActive(active + 1);
    else if (e.key === 'ArrowUp') setActive(active - 1);
    else if (e.key === 'PageDown') setActive(active + page);
    else if (e.key === 'PageUp') setActive(active - page);
    else if (e.key === 'Enter') pick(active);
    else return;
    e.preventDefault();
  });
  $('#picker-list').addEventListener('click', (e) => { const o = e.target.closest('.opt'); if (o) pick(+o.dataset.i); });
  $('#picker-list').addEventListener('mousemove', (e) => { const o = e.target.closest('.opt'); if (o && +o.dataset.i !== active) setActive(+o.dataset.i, false); });
  $('#picker-cats').addEventListener('click', (e) => {
    const b = e.target.closest('[data-cat]');
    if (!b) return;
    toggleCategory(b.dataset.cat);
    active = 0; renderList();
    $('#picker-list').scrollTop = 0;
  });
  $('#picker').addEventListener('click', (e) => { if (e.target === $('#picker') || e.target.closest('[data-close]')) closePicker(); });
  $('#picker').addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); closePicker(); }
    if (e.key === 'Tab') {  // keep focus inside the dialog
      const f = [...$('#picker').querySelectorAll('button, input')].filter((x) => !x.hidden);
      const i = f.indexOf(document.activeElement);
      if (e.shiftKey && i <= 0) { f[f.length - 1].focus(); e.preventDefault(); }
      else if (!e.shiftKey && i === f.length - 1) { f[0].focus(); e.preventDefault(); }
    }
  });
}
