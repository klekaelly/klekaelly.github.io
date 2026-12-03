// One product: its photo and story, nutrition and ingredients, products like it, and (when you
// want it) every field the website returned and the fields not captured yet.

import { api } from "../core/api.js";
import { h } from "../core/dom.js";
import { day, num, price, title } from "../core/format.js";
import { lines } from "../ui/charts.js";
import { calc, card, cardHead, cell, chartBox, table, tile } from "../ui/components.js";
import { photo, shelf } from "../ui/product-card.js";
import { browseFor } from "./browse.js";

// Computed by this dashboard, or summarized from other fields: not shown as "returned by the website"
const DERIVED = ["price", "popularity_score", "published", "snapshot", "store_code", "popularity_rank", "history", "days_listed",
  "categories", "section", "aisle", "image", "image_large", "tags", "dietary", "is_new", "size", "related", "trend", "going_fast_rank",
  "unit_price", "unit", "label", "promoted", "allergy", "country", "current"];
const INDENTED = { "Saturated Fat": 1, "Trans Fat": 1, "Dietary Fiber": 1, "Total Sugars": 1, "Includes": 2 };

// Nested values (nutrition panels, ingredients, categories...) as readable JSON; plain values as text.
function showValue(v) {
  if (v !== null && typeof v === "object") return h("pre", { class: "code" }, JSON.stringify(v, null, 2));
  return String(v);
}

// The website's story fields are HTML. They're parsed (never inserted as HTML) and shown as plain paragraphs.
function paragraphs(html) {
  if (!html || typeof html !== "string") return [];
  const doc = new DOMParser().parseFromString(html, "text/html");
  const blocks = [...doc.body.querySelectorAll("p, li")].map((n) => n.textContent.trim()).filter(Boolean);
  return blocks.length ? blocks : [doc.body.textContent.trim()].filter(Boolean);
}

const sentence = (s) => { const t = String(s).trim().toLowerCase(); return t.charAt(0).toUpperCase() + t.slice(1); };
const ordered = (list, key) => [...(list || [])].filter(Boolean).sort((a, b) => (a[key] ?? 0) - (b[key] ?? 0));

// The website gives % daily value as a fraction (".12" = 12%)
function percent(dv) {
  const n = parseFloat(dv);
  return Number.isFinite(n) ? `${Math.round(n <= 1 ? n * 100 : n)}%` : "";
}

function nutritionLabel(panel) {
  return h("div", { class: "nlabel" },
    panel.panel_title ? h("div", { class: "nlabel-panel" }, panel.panel_title) : null,
    h("div", { class: "nlabel-title" }, "Nutrition Facts"),
    panel.servings_per_container ? h("div", { class: "small" }, panel.servings_per_container) : null,
    panel.serving_size ? h("div", { class: "nlabel-serving" }, h("strong", {}, "Serving size"), h("strong", {}, panel.serving_size)) : null,
    h("div", { class: "nlabel-cal" }, h("span", {}, "Calories"), h("span", {}, String(panel.calories_per_serving ?? "—").trim())),
    h("div", { class: "nlabel-dv small" }, "% Daily Value"),
    ordered(panel.details, "display_seq").map((d) => h("div", { class: `nlabel-row indent-${INDENTED[d.nutritional_item] || 0}` },
      h("span", {}, h(INDENTED[d.nutritional_item] ? "span" : "strong", {}, d.nutritional_item), ` ${d.amount || ""}`),
      h("strong", {}, percent(d.percent_dv)))));
}

function chipLink(label, filter) {
  return h("button", { type: "button", class: "fchip", onclick: () => browseFor(filter) }, label);
}

// Popularity rank and price across the weekly history (src/history.py), when there are two or more points
function overTime(p) {
  const t = p.trend || [];
  if (t.length < 2) return null;
  const when = (x) => new Date(x.captured_at || `${x.captured}T12:00:00`);
  const sameDay = new Set(t.map((x) => x.captured)).size < t.length;
  const labels = t.map((x) => when(x).toLocaleDateString(undefined, { month: "short", day: "numeric", ...(sameDay ? { hour: "numeric", minute: "2-digit" } : {}) }));
  const priceHost = chartBox();
  const node = card(cardHead("Price over time", `Week by week since ${day(t[0].captured)}`), priceHost);
  requestAnimationFrame(() => {
    lines(priceHost, { label: "Price over time", labels, height: 180, includeZero: false, yFormat: (v) => price(v),
      series: [{ cls: "s1", values: t.map((x) => x.price), dots: true }],
      tooltip: (i) => [labels[i], [["c1", "Price", price(t[i].price)], [null, "Label", t[i].label || "—"]]] });
  });
  return node;
}

function back() {
  return h("a", { href: "#browse", onclick: (e) => { if (history.length > 1) { e.preventDefault(); history.back(); } } }, "← Back");
}

export async function product(view, sku) {
  const [p, m] = await Promise.all([api(`/api/products/${encodeURIComponent(sku)}`), Promise.resolve({ product_fields: [] })]);
  const raw = Object.entries(p).filter(([k]) => !DERIVED.includes(k));
  const missing = m.product_fields.filter((f) => !f.in_snapshots);
  const groups = {};
  for (const f of missing) (groups[f.group] = groups[f.group] || []).push(f);
  const story = paragraphs(p.item_story_marketing || p.item_story_qil || p.item_description);
  const use = paragraphs(p.use_and_demo);
  const nutrition = ordered(p.nutrition, "display_sequence").filter((n) => n.details && n.details.length);
  const ingredients = ordered(p.ingredients, "display_sequence").map((i) => i.ingredient).filter(Boolean);
  const allergens = ordered(p.allergens, "display_sequence").map((i) => i.ingredient).filter(Boolean);
  const timeline = overTime(p);
  const site = p.url_key ? `https://www.traderjoes.com/home/products/pdp/${p.url_key}` : null;
  const details = [
    ["Sold as", p.size], ["Country of origin", p.country_of_origin], ["Made in", p.country_of_manufacture],
    ["First published", p.published ? day(p.published) : null], ["Last published", p.last_published_date ? day(p.last_published_date) : null],
    ["Label", p.product_label], ["Promotion", p.promotion && p.promotion !== "0" ? p.promotion : null],
    ["SKU", p.sku],
  ].filter(([, v]) => v);

  view.replaceChildren(...[   // optional sections are null; replaceChildren would print them as text
    h("p", {}, back()),
    h("div", { class: "card phero" },
      photo(p, { large: true }),
      h("div", { class: "phero-text" },
        p.categories.length ? h("div", { class: "crumbs small" }, p.categories.map((c, i) => [i ? " › " : "",
          i < 2 ? h("button", { type: "button", class: "link", onclick: () => browseFor(i === 0 ? { section: c } : { section: p.categories[0], aisle: c }) }, c) : c])) : null,
        h("h2", { class: "big-name" }, title(p.name)),
        h("p", { class: "phero-price" }, price(p.price), p.size ? h("span", { class: "muted" }, ` · ${p.size}`) : null),
        h("div", { class: "chip-row" },
          p.is_new ? h("span", { class: "pbadge new" }, "New") : null,
          p.dietary.map((d) => chipLink(d, { tag: d })), p.tags.map((t) => chipLink(t, { tag: t }))),
        story.length ? h("div", { class: "story" }, story.map((s) => h("p", {}, s))) : null,
        site ? h("p", { class: "small" }, h("a", { href: site, target: "_blank", rel: "noopener noreferrer" }, "See it on traderjoes.com ↗")) : null)),
    h("div", { class: "tiles" },
      tile("First published", day(p.published), { sub: p.days_listed != null ? `${p.days_listed} days before the snapshot` : "" })),
    nutrition.length || ingredients.length || allergens.length || use.length ? h("div", { class: "pcols" },
      nutrition.length ? card(cardHead("Nutrition"), h("div", { class: "nlabels" }, nutrition.map(nutritionLabel))) : null,
      ingredients.length || allergens.length || use.length ? card(
        ingredients.length ? [cardHead("Ingredients"), h("p", { class: "ingredients" }, ingredients.map((x, i) => (i ? String(x).trim().toLowerCase() : sentence(x)).replace(/[.,;]\s*$/, "")).join(", "))] : null,
        allergens.length ? [h("h3", { class: "sub-head" }, "Allergens"), h("ul", { class: "allergens" }, allergens.map((a) => h("li", {}, sentence(a))))] : null,
        use.length ? [h("h3", { class: "sub-head" }, "How to use it"), use.map((s) => h("p", {}, s))] : null) : null) : null,
    card(cardHead("Details"), h("dl", { class: "details" }, details.map(([k, v]) => [h("dt", {}, k), h("dd", {}, v)]))),
    shelf("Goes with this", "products the website links to this one", p.related.linked),
    shelf(`More from ${p.aisle || "this aisle"}`, "from the same aisle", p.related.aisle),
    timeline,
    !timeline && p.history.length > 1 ? card(cardHead("Across snapshots"), table([["Week of"], ["Price", "num"]],
      p.history.map((x) => h("tr", {}, cell(day(x.captured), x.captured, ""), cell(price(x.price), x.price))), "")) : null,
  ].filter(Boolean));
}
