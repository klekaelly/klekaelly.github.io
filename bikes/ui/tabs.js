// Panel tabs. Each tab is a <section class="tab" data-tab="id" data-label="Label"> inside the panel.
// index.html has Frame, Compare and Map. Wave 2 adds Fit and Parts either as sections in index.html or with
//     addTab({ id: 'fit', label: 'Fit', after: 'map' })  → returns the new (empty) section element to fill.
// selectTab(id) shows one; on('change', why => why === 'tab' && ...) tells a tab it became visible.
import { state } from './state.js';

const nav = () => document.querySelector('.tabs');
const sections = () => [...document.querySelectorAll('section.tab')];
let onSelect = () => {};

export function initTabs(select) {
  onSelect = select;
  renderNav();
  nav().addEventListener('click', (e) => { const b = e.target.closest('[role=tab]'); if (b) onSelect(b.dataset.tab); });
  nav().addEventListener('keydown', (e) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    const ids = sections().map((s) => s.dataset.tab);
    let i = ids.indexOf(state.tab);
    i = e.key === 'Home' ? 0 : e.key === 'End' ? ids.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : -1) + ids.length) % ids.length;
    onSelect(ids[i]);
    nav().querySelector(`[data-tab="${ids[i]}"]`).focus();
    e.preventDefault();
  });
}

function renderNav() {
  nav().innerHTML = sections().map((s) => `<button type="button" role="tab" id="tab-${s.dataset.tab}" data-tab="${s.dataset.tab}"
    aria-controls="sec-${s.dataset.tab}" aria-selected="false" tabindex="-1">${s.dataset.label}</button>`).join('');
  for (const s of sections()) { s.id = `sec-${s.dataset.tab}`; s.setAttribute('role', 'tabpanel'); s.setAttribute('aria-labelledby', `tab-${s.dataset.tab}`); }
  showTab(state.tab);
}

export function hasTab(id) { return sections().some((s) => s.dataset.tab === id); }

export function showTab(id) {
  if (!hasTab(id)) id = 'frame';
  for (const s of sections()) s.hidden = s.dataset.tab !== id;
  document.body.dataset.section = id;  // the page layout follows the section (style.css: body[data-section=…])
  nav().querySelectorAll('[role=tab]').forEach((b) => {
    const on = b.dataset.tab === id;
    b.setAttribute('aria-selected', on);
    b.tabIndex = on ? 0 : -1;
  });
  return id;
}

export function addTab({ id, label, after }) {
  const sec = document.createElement('section');
  sec.className = 'tab'; sec.dataset.tab = id; sec.dataset.label = label; sec.hidden = true;
  const ref = after && document.querySelector(`section.tab[data-tab="${after}"]`);
  if (ref) ref.after(sec); else document.querySelector('section.tab:last-of-type').after(sec);
  renderNav();
  return sec;
}
