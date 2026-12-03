// Browse: the products as a store you can wander. Insights at the top (features/insights.js); then search,
// pick a section and aisle, narrow by tags, or just scroll; shelves of popular and newly arrived products
// when nothing is chosen.

import { api } from "../core/api.js";
import { debounce, h } from "../core/dom.js";
import { day } from "../core/format.js";
import { search as fuzzySearch } from "../core/search.js";
import { insightsPanel } from "../features/insights.js";
import { weeklyNudge } from "./trends.js";
import { photosOn, productCard, setPhotos, shelf } from "../ui/product-card.js";

const BATCH = 48;          // cards added each time the grid's end scrolls into view
const SHELF_SIZE = 14;
const TOP_TAGS = 12;
const byRank = (a, b) => (a.popularity_rank ?? 1e9) - (b.popularity_rank ?? 1e9);
const SORTS = {
  match: ["Best match", byRank],   // while searching: by how well each product matches (see draw)
  newest: ["Newest first", (a, b) => (b.published || "").localeCompare(a.published || "") || byRank(a, b)],
  cheap: ["Price: low to high", (a, b) => (a.price ?? 1e9) - (b.price ?? 1e9)],
  dear: ["Price: high to low", (a, b) => (b.price ?? -1) - (a.price ?? -1)],
  name: ["A to Z", (a, b) => a.name.localeCompare(b.name)],
};

// Kept while the dashboard is open, so coming back from a product finds the page as you left it
const state = { q: "", section: null, aisle: null, tags: new Set(), sort: "newest", shown: BATCH, allTags: false, scrollY: 0, returning: false };
let observer = null;

/** Open the browse page filtered to a section, aisle or tag (used by a product page's chips). */
export function browseFor({ section = null, aisle = null, tag = null } = {}) {
  Object.assign(state, { q: "", section, aisle, tags: new Set(tag ? [tag] : []), shown: BATCH, scrollY: 0, returning: false });
  location.hash = "#browse";
}

const tagsOf = (p) => [...(p.is_new ? ["New"] : []), ...p.dietary, ...p.tags];
const filtering = () => state.q || state.section || state.aisle || state.tags.size;


function counts(list, key) {
  const c = new Map();
  for (const p of list) for (const k of [].concat(key(p) ?? [])) c.set(k, (c.get(k) || 0) + 1);
  return [...c.entries()].sort((a, b) => b[1] - a[1]);
}

function chip(label, count, active, onclick, cls = "") {
  return h("button", { type: "button", class: `fchip ${cls}${active ? " on" : ""}`, "aria-pressed": active ? "true" : "false", onclick },
    label, count != null ? h("span", { class: "fchip-n" }, count.toLocaleString()) : null);
}

export async function browse(view) {
  if (observer) observer.disconnect();
  const [d, insights] = await Promise.all([api("/api/products"), insightsPanel().catch(() => null)]);
  const all = d.products.filter((p) => p.current);   // the current catalog; older-only products are in Table & charts
  const older = d.products.length - all.length;
  const returning = state.returning;
  state.returning = false;

  const search = h("input", { type: "search", class: "big-search", placeholder: `Search ${all.length.toLocaleString()} products: names, aisles, tags (typos are fine)…`,
    value: state.q, "aria-label": "Search products" });
  const sort = h("select", { "aria-label": "Sort" }, Object.entries(SORTS).map(([k, [label]]) => h("option", { value: k, selected: k === state.sort }, label)));
  const photos = h("input", { type: "checkbox", checked: photosOn() });
  const surprise = h("button", { type: "button" }, "Surprise me");
  const filters = h("div", { class: "filters" });
  const shelves = h("div", { class: "shelves" });
  const gridHead = h("div", { class: "grid-head" });
  const grid = h("div", { class: "pgrid" });
  const sentinel = h("div", { class: "sentinel", "aria-hidden": "true" });
  let results = [];

  const fill = () => {   // add cards up to state.shown
    grid.append(...results.slice(grid.childElementCount, state.shown).map(productCard));
    sentinel.hidden = grid.childElementCount >= results.length;
  };

  const draw = () => {
    const q = state.q.trim();
    // Fuzzy search (core/search.js): typos, abbreviations and partial words; "Best match" orders by its score
    const found = q ? fuzzySearch(all, q) : { products: all, exact: true, scores: null };
    const base = found.products.filter((p) => [...state.tags].every((t) => tagsOf(p).includes(t)));
    const inSection = state.section ? base.filter((p) => p.section === state.section) : base;
    const order = state.sort === "match" && found.scores ? (a, b) => found.scores.get(b) - found.scores.get(a) || byRank(a, b) : SORTS[state.sort][1];
    results = (state.aisle ? inSection.filter((p) => p.aisle === state.aisle) : inSection).sort(order);

    const sectionRow = h("div", { class: "chip-line" },
      chip("Everything", base.length, !state.section, () => { state.section = state.aisle = null; redraw(); }),
      counts(base, (p) => p.section).map(([s, n]) => chip(s, n, state.section === s, () => { state.section = state.section === s ? null : s; state.aisle = null; redraw(); })));
    const aisleRow = state.section ? h("div", { class: "chip-line aisles" },
      counts(inSection, (p) => p.aisle).map(([a, n]) => chip(a, n, state.aisle === a, () => { state.aisle = state.aisle === a ? null : a; redraw(); }))) : null;
    const tagCounts = counts(results, tagsOf);
    const special = tagCounts.filter(([t]) => t === "New" || t === "Going fast" || all.some((p) => p.dietary.includes(t)));
    const fun = tagCounts.filter((x) => !special.includes(x));
    const chosen = [...state.tags].filter((t) => !tagCounts.some(([x]) => x === t)).map((t) => [t, 0]);
    const toggleTag = (t) => () => { state.tags.has(t) ? state.tags.delete(t) : state.tags.add(t); redraw(); };
    const tagRow = h("div", { class: "chip-line tags" },
      [...chosen, ...special].map(([t, n]) => chip(t, n, state.tags.has(t), toggleTag(t), t === "New" || t === "Going fast" ? "new" : "diet")),
      (state.allTags ? fun : fun.slice(0, TOP_TAGS)).map(([t, n]) => chip(t, n, state.tags.has(t), toggleTag(t), "fun")),
      fun.length > TOP_TAGS ? h("button", { type: "button", class: "link small", onclick: () => { state.allTags = !state.allTags; redraw(); } },
        state.allTags ? "fewer tags" : `+${fun.length - TOP_TAGS} more tags`) : null);
    filters.replaceChildren(...[sectionRow, aisleRow, tagCounts.length || chosen.length ? tagRow : null].filter(Boolean));

    shelves.replaceChildren(...(filtering() ? [] : [
      shelf("Just arrived", "newest first-published date", [...all].filter((p) => p.published).sort(SORTS.newest[1]).slice(0, SHELF_SIZE)),
      shelf("New", "marked new on the website", all.filter((p) => p.is_new).sort(SORTS.newest[1]).slice(0, SHELF_SIZE)),
    ].filter(Boolean)));

    gridHead.replaceChildren(...[
      h("h3", {}, filtering() ? `${results.length.toLocaleString()} ${results.length === 1 ? "product" : "products"}` : "All products",
        filtering() ? null : h("span", { class: "muted small" }, ` · ${results.length.toLocaleString()}`)),
      q && results.length && !found.exact ? h("span", { class: "close-note small" }, `No exact matches for “${q}”: showing close matches`) : null,
      filtering() ? h("button", { type: "button", class: "link", onclick: () => {
        Object.assign(state, { q: "", section: null, aisle: null, tags: new Set() }); search.value = ""; redraw(); } }, "Clear all") : null,
    ].filter(Boolean));   // replaceChildren would print null as text
    grid.replaceChildren(...(results.length ? [] : [h("p", { class: "muted" }, "Nothing matches. Try fewer filters or another word.")]));
    fill();
  };
  const redraw = () => { state.shown = BATCH; draw(); };

  search.addEventListener("input", debounce(() => {
    state.q = search.value;
    // Searching orders by best match (unless you chose another order); clearing the search goes back to popular
    if (state.q.trim() && state.sort === "newest") state.sort = "match";
    if (!state.q.trim() && state.sort === "match") state.sort = "newest";
    sort.value = state.sort;
    redraw();
  }, 150));
  sort.addEventListener("change", () => { state.sort = sort.value; redraw(); });
  photos.addEventListener("change", () => { setPhotos(photos.checked); draw(); });
  surprise.addEventListener("click", () => {
    const pool = results.length ? results : all;
    location.hash = `#product/${encodeURIComponent(pool[Math.floor(Math.random() * pool.length)].sku)}`;
  });
  // Remember where you were when opening a product
  view.addEventListener("click", (e) => { if (e.target.closest(".pcard")) { state.scrollY = scrollY; state.returning = true; } });

  const newest = d.summary.snapshots.at(-1);
  view.replaceChildren(...[
    weeklyNudge(d.summary),
    insights,
    h("div", { class: "card browse-head" },
      h("div", { class: "search-row" }, search,
        h("label", { class: "control" }, h("span", { class: "control-label" }, "Sort"), sort),
        h("label", { class: "control check", title: "Photos are loaded by your browser from traderjoes.com, only for products on screen. Off: aisle icons." },
          photos, h("span", {}, "Photos")),
        surprise),
      filters),
    shelves,
    h("div", { class: "card" }, gridHead, grid, sentinel),
  ].filter(Boolean));

  draw();
  observer = new IntersectionObserver((entries) => {
    if (entries.some((e) => e.isIntersecting) && grid.childElementCount < results.length) { state.shown += BATCH; fill(); }
  }, { rootMargin: "800px 0px" });
  observer.observe(sentinel);
  if (returning) {
    requestAnimationFrame(() => scrollTo(0, state.scrollY));
    return true;   // keep this scroll position (see main.js)
  }
  return false;
}
