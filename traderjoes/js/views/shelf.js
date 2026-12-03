// New Items (public demo): everything the website marks as new, newest first, grouped by aisle,
// plus products back for the season. Replaces the New Item Shelf in the public copy.

import { api } from "../core/api.js";
import { h } from "../core/dom.js";
import { day, price, title } from "../core/format.js";
import { productCard } from "../ui/product-card.js";
import { card, cardHead, cell, linkRow, table } from "../ui/components.js";

const open = (p) => `#product/${encodeURIComponent(p.sku)}`;

export async function newShelf(view) {
  const [d, s] = await Promise.all([api("/api/products"), api("/api/new-shelf")]);
  const items = d.products.filter((p) => p.current && p.is_new)
    .sort((a, b) => (b.published || "").localeCompare(a.published || "") || a.name.localeCompare(b.name));
  if (!items.length) {
    view.replaceChildren(card(cardHead("New Items"), h("p", {}, "Nothing is marked new right now.")));
    return;
  }
  const groups = new Map();
  for (const p of items) {
    const key = p.aisle || p.section || "More";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(p);
  }
  const ordered = [...groups].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
  const head = card(cardHead("New Items", `${items.length} new products, newest first.`));
  const aisles = ordered.map(([aisle, ps]) => card(cardHead(aisle, `${ps.length} new`), h("div", { class: "pgrid" }, ps.map((p) => productCard(p)))));
  const back = (s.returning || []).length ? card(cardHead("Back for the season", "Returning favorites, recently listed again"),
    table([["Product"], ["Aisle"], ["Price", "num"], ["Back since", "num"]],
      s.returning.map((p) => linkRow([h("td", { class: "wrap" }, h("a", { href: open(p) }, title(p.name))), cell(p.aisle || "—", p.aisle, "small wrap"),
        cell(price(p.price), p.price), cell(day(p.published), p.published_at)], open(p), "Open this product")), "", "returning")) : null;
  view.replaceChildren(...[head, ...aisles, back].filter(Boolean));
}
