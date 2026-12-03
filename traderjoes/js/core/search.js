// Fuzzy product search, for Browse and All products. Forgiving on purpose: the website's names are
// abbreviated ("HOL COOKIES CHOC", "ORG", "UNSWT"), and you may not remember them exactly. A product
// matches when every word you type matches one of its words, by any of (best first):
//   * the same word, ignoring plurals ("cookie" = COOKIES) and accents ("creme" = CRÈME)
//   * the start of a word, while you're still typing ("pump" → PUMPKIN); the last word you're typing
//     counts from its first letter, in the name ("flan m" keeps HOL FLAN MAPLE), the others from two letters
//   * a known abbreviation, either way ("chocolate" → CHOC, "ckn" → CHICKEN, "peanut butter" → PB), from
//     ABBREVIATIONS, and a few store words ("frozen" → the From The Freezer aisle), from SAY
//   * two of its words run together ("joejoes" → JOE JOES)
//   * the end of a compound word ("berry" → STRAWBERRY, "cake" → CHEESECAKE), but not an "un-" word
//     ("sweet" isn't UNSWEETENED) or a word that only happens to end that way ("table" isn't VEGETABLE)
//   * a near spelling, but only for a word that's in no product: a real word like "bread" is taken as
//     meant, so it doesn't drift to BREAKFAST or "butter" to BATTER; "pumkin" or "gnocci" (in no
//     product) gets one typo in a word of 4+ letters, two in 8+ (PUMPKIN, GNOCCHI)
// Words count in the name first, then the aisle and section, then tags. Results come best match first.

// The website's abbreviations, found in the catalog's own names (words that aren't in a dictionary).
const ABBREVIATIONS = {
  hol: "holiday", org: "organic", choc: "chocolate", pk: "pack", pkg: "package", tj: "trader joes", tjs: "trader joes",
  veg: "vegetable veggie", dk: "dark", fto: "fair trade organic", gf: "gluten free", sauv: "sauvignon", abf: "antibiotic free",
  spf: "sunscreen", bqt: "bouquet", ev: "everything", phal: "orchid", chard: "chardonnay", cinn: "cinnamon", cran: "cranberry",
  rstd: "roasted", rtd: "ready to drink", slcd: "sliced", unswt: "unsweetened", swt: "sweet", bnls: "boneless", brkfst: "breakfast",
  ckn: "chicken", chkn: "chicken", drsng: "dressing", frsh: "fresh", grk: "greek", grndr: "grinder", mozz: "mozzarella", nf: "nonfat",
  pom: "pomegranate", prem: "premium", sknls: "skinless", smkd: "smoked", sparkl: "sparkling", sri: "sriracha", bkd: "baked",
  blsmc: "balsamic", brwn: "brown", bott: "bottle", pb: "peanut butter", bbq: "barbecue", mac: "macaroni", asst: "assorted",
  oz: "ounce", lb: "pound", lt: "liter", pinapp: "pineapple", parm: "parmesan", ched: "cheddar", van: "vanilla",
};
// Words people say that the catalog says differently (the aisle is "From The Freezer", not "frozen")
const SAY = { frozen: "freezer", fridge: "refrigerated", veggie: "vegetable", veggy: "vegetable", bev: "beverage", drink: "beverage" };
// Words that end in another word without being a kind of it ("rice" isn't LICORICE, "table" isn't VEGETABLE):
// typed word → product words (stems) it must not match by their ending. Found by checking every catalog word.
const FALSE_COMPOUNDS = {
  rice: ["licorice"], side: ["outside"], lime: ["sublime"], bell: ["barebell"], lake: ["cornflake", "snowflake"],
  less: "*", mole: ["guacamole"], night: ["midnight", "overnight"], otto: ["risotto"], ride: ["fluoride"],
  ridge: ["porridge"], room: ["mushroom"], table: ["vegetable"], thing: ["everything"], plant: ["eggplant"],
};
const falseCompound = (q, w) => FALSE_COMPOUNDS[q] === "*" || (FALSE_COMPOUNDS[q] || []).includes(w);
const STOP = new Set(["and", "the", "of", "with", "a", "an", "in", "on", "for", "to"]);

/** Lowercase words without accents or punctuation, "&" as "and", numbers split from units ("8oz" → 8 oz). */
export function words(text) {
  return String(text || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/&/g, " and ").replace(/['’]/g, "").replace(/(\d)([a-z])/g, "$1 $2").replace(/([a-z])(\d)/g, "$1 $2")
    .split(/[^a-z0-9]+/).filter(Boolean);
}

/** A word without its plural ending, so "cookie" and "cookies", "berry" and "berries" meet
    (-ies, -ie and -y all end in y: cookies, cookie → cooky; berries, berry → berry). */
export function stem(w) {
  if (w.length > 4 && w.endsWith("ies")) return `${w.slice(0, -3)}y`;
  if (w.length > 4 && w.endsWith("ie")) return `${w.slice(0, -2)}y`;
  if (w.length > 4 && /(ches|shes|sses|xes|oes)$/.test(w)) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) return w.slice(0, -1);
  return w;
}

/** Edit distance with swapped neighbors counting as one (Damerau-Levenshtein), stopping early past max. */
export function distance(a, b, max = 2) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const prev2 = new Array(b.length + 1), prev = new Array(b.length + 1), cur = new Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    let rowMin = cur[0];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cur[j] = Math.min(cur[j], prev2[j - 2] + 1);
      rowMin = Math.min(rowMin, cur[j]);
    }
    if (rowMin > max) return max + 1;
    for (let j = 0; j <= b.length; j++) { prev2[j] = prev[j]; prev[j] = cur[j]; }
  }
  return prev[b.length];
}

/** The searchable words of a product, by field, with abbreviations spelled out and neighbors joined. */
function indexOf(p) {
  const field = (text, weight) => {
    const ws = words(text);
    const out = [];
    ws.forEach((w, i) => {
      if (w.length < 2 && !/\d/.test(w)) return;          // "R-" and "A-" produce prefixes, stray letters
      out.push({ w: stem(w), raw: w, weight });
      for (const full of words(ABBREVIATIONS[w] || "")) out.push({ w: stem(full), raw: full, weight, abbr: true });
      if (ws[i + 1]) out.push({ w: w + ws[i + 1], raw: w + ws[i + 1], weight, joined: true });
    });
    return out;
  };
  return [...field(p.name, 1), ...field(`${p.aisle || ""} ${p.section || ""}`, 0.7),
    ...field([...(p.tags || []), ...(p.dietary || []), p.label || ""].join(" "), 0.6)];
}
const cache = new WeakMap();
const index = (p) => cache.get(p) || cache.set(p, indexOf(p)).get(p);

/** How well one typed word matches one product word: 0 to 1, and whether it's an exact-style match.
    known: the word is in some product, so it's meant as typed (no typo-forgiveness).
    typing: it's the last word and no space follows it yet, so it may be the start of a word ("m" of "maple"). */
function wordScore(q, t, known, typing = false) {
  if (t.w === q) return [t.abbr ? 0.95 : 1, true];
  // One letter is too little to go on outside the name (the aisle "Meat..." would keep FLANK STEAK for "flan m")
  if ((q.length >= 2 || (typing && t.weight === 1)) && t.w.startsWith(q)) return [t.joined ? 0.8 : 0.9, true];
  if (typing && (q.length >= 2 || t.weight === 1) && t.raw.startsWith(q)) return [0.9, true];   // "cooki": COOKIE's stem is "cooky", its spelling isn't
  if (q.length < 4) return [0, false];
  if (!t.joined && !t.abbr && t.w.length - q.length >= 3 && t.w.endsWith(q) && !t.w.startsWith("un") && !falseCompound(q, t.w)) {
    return [0.6, true];                                     // the end of a compound: blueBERRY, cheeseCAKE
  }
  if (known) return [0, false];
  const max = q.length >= 8 ? 2 : 1;
  const d = distance(q, t.w, max);
  if (d <= max) return [0.75 - 0.1 * (d - 1), false];
  if (t.w.length > q.length && distance(q, t.w.slice(0, q.length), 1) <= 1) return [0.6, false];   // still typing, with a typo
  return [0, false];
}

/** Every word in the products (as stems, abbreviations spelled out): typed words found here aren't typos. */
const vocabularies = new WeakMap();
function vocabulary(products) {
  if (!vocabularies.has(products)) vocabularies.set(products, new Set(products.flatMap((p) => index(p).filter((t) => !t.joined).map((t) => t.w))));
  return vocabularies.get(products);
}

/** A typed word, and what else it can mean: an abbreviation spelled out ("ckn" → chicken), a store word. */
function alternatives(q) {
  const out = [[q, 1]];
  for (const extra of [ABBREVIATIONS[q], SAY[q]]) {
    const ws = words(extra || "");
    if (ws.length === 1) out.push([stem(ws[0]), 0.95]);
  }
  return out;
}

/** Score a product for a query: { score, exact } (score 0 = no match). vocab: vocabulary(products). */
export function score(p, query, vocab = new Set()) {
  const typed = words(query);
  const typingLast = typed.length && !/\s$/.test(query) ? typed.at(-1) : null;   // still being typed: no space after it
  const qs = typed.filter((w) => !STOP.has(w)).map(stem);   // filler words ("and", "the") are skipped, typed or not
  if (!qs.length) return { score: 1, exact: true };
  if (qs.length === 1 && /^\d+$/.test(qs[0]) && p.sku && p.sku.startsWith(qs[0])) return { score: 1.2, exact: true };   // a SKU
  const ws = index(p);
  let total = 0, exact = true;
  for (const [i, q] of qs.entries()) {
    const typing = i === qs.length - 1 && typingLast !== null && !STOP.has(typingLast);
    let best = 0, bestExact = false;
    for (const [alt, factor] of alternatives(q)) {
      for (const t of ws) {
        const [s, ex] = wordScore(alt, t, vocab.has(alt), typing);
        if (s * t.weight * factor > best) { best = s * t.weight * factor; bestExact = ex; }
        if (best >= 1) break;
      }
    }
    if (best < 0.3) return { score: 0, exact: false };
    total += best;
    exact = exact && bestExact;
  }
  return { score: total / qs.length, exact };
}

/** The products matching a query, best first (ties: most popular first). exact: whether any matched without typo-forgiveness. */
export function search(products, query) {
  const scored = [], vocab = vocabulary(products);
  for (const p of products) {
    const s = score(p, query, vocab);
    if (s.score > 0) scored.push({ p, ...s });
  }
  scored.sort((a, b) => b.score - a.score || (a.p.popularity_rank ?? 1e9) - (b.p.popularity_rank ?? 1e9));
  return { products: scored.map((s) => s.p), exact: scored.some((s) => s.exact), scores: new Map(scored.map((s) => [s.p, s.score])) };
}
