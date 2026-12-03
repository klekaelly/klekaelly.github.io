// Product cards and photos, shared by the browse page and a product's page.
//
// Photos are the website's own (traderjoes.com), loaded by your browser only for cards on screen
// ("lazy"). They can be switched off on the browse page: then, or when a photo can't load, the
// card shows an icon for the product's aisle instead. Nothing else on the page leaves this computer.

import { h, storageGet, storageSet } from "../core/dom.js";
import { price, title } from "../core/format.js";

const PHOTOS_KEY = "tj.photos";
export const photosOn = () => storageGet(PHOTOS_KEY, true);
export const setPhotos = (on) => storageSet(PHOTOS_KEY, !!on);

const AISLE_ICONS = {
  "Snacks & Sweets": "🍫", "From The Freezer": "🧊", "For the Pantry": "🥫", "Fresh Prepared Foods": "🥗",
  "Meat, Seafood & Plant-based": "🥩", "Bakery": "🥖", "Fresh Fruits & Veggies": "🥕", "Cheese": "🧀",
  "Dips, Sauces & Dressings": "🫙", "Dairy & Eggs": "🥚", "Wine, Beer & Liquor": "🍷", "Juices & More": "🧃",
  "For the Face & Body": "🧴", "Coffee & Tea": "☕", "Household Essentials": "🧽", "Water (Sparkling & Still)": "💧",
  "Pet Stuff": "🐾", "Sodas & Mixers": "🥤", "Non-Dairy Bev": "🥛", "Nutritional Supplements": "💊", "Bouquets": "💐",
};
const SECTION_ICONS = { "Food": "🍽️", "Beverages": "🥤", "Everything Else": "🛍️", "Flowers & Plants": "🌷", "Plants": "🪴" };
const SECTION_TINT = { "Food": "t1", "Beverages": "t2", "Everything Else": "t3", "Flowers & Plants": "t4", "Plants": "t4" };

export const iconFor = (p) => AISLE_ICONS[p.aisle] || SECTION_ICONS[p.section] || "🛒";

function icon(p) {
  return h("div", { class: `photo-icon ${SECTION_TINT[p.section] || ""}`, role: "img", "aria-label": p.aisle || p.section || "product" },
    h("span", { "aria-hidden": "true" }, iconFor(p)));
}

/** A product's photo (or its aisle icon), in a square frame. */
export function photo(p, { large = false } = {}) {
  const frame = h("div", { class: `photo${large ? " large" : ""}` });
  const src = large ? p.image_large || p.image : p.image;
  if (!src || !photosOn()) {
    frame.append(icon(p));
    return frame;
  }
  // The icon shows until the photo arrives, and stays if it can't load
  const img = h("img", { src, alt: "", loading: "lazy", decoding: "async", referrerpolicy: "no-referrer" });
  img.addEventListener("load", () => img.classList.add("loaded"), { once: true });
  img.addEventListener("error", () => img.remove(), { once: true });
  frame.append(icon(p), img);
  return frame;
}

/** A product as a card: photo, name, price and size, and what's notable about it. */
export function productCard(p) {
  return h("a", { class: "pcard", href: `#product/${encodeURIComponent(p.sku)}`, "data-sku": p.sku },
    photo(p),
    h("div", { class: "pcard-body" },
      h("div", { class: "pcard-aisle" }, p.aisle || p.section || ""),
      h("div", { class: "pcard-name" }, title(p.name)),
      h("div", { class: "pcard-price" }, price(p.price), p.size ? h("span", { class: "muted" }, ` · ${p.size}`) : null),
      h("div", { class: "pcard-badges" },
        p.is_new ? h("span", { class: "pbadge new" }, "New") : null,
        p.dietary.slice(0, 2).map((d) => h("span", { class: "pbadge" }, d)))));
}

/** A titled, sideways-scrolling row of product cards. */
export function shelf(heading, sub, items) {
  if (!items.length) return null;
  return h("section", { class: "shelf" },
    h("div", { class: "shelf-head" }, h("h3", {}, heading), sub ? h("span", { class: "muted small" }, sub) : null),
    h("div", { class: "shelf-row" }, items.map(productCard)));
}
