// Formatting prices, dates and names.

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
export const price = (n) => (n == null ? "—" : money.format(n));
export const day = (iso) => (iso ? new Date(iso.slice(0, 10) + "T12:00:00").toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "—");
export const shortDay = (iso) => new Date(iso.slice(0, 10) + "T12:00:00").toLocaleDateString(undefined, { month: "short", day: "numeric" });
export const num = (n) => (n == null ? "—" : n.toLocaleString(undefined, { maximumFractionDigits: 1 }));
// The website's names are upper case ("ROOT BEER FLOAT PIECES"): show them in title case, keeping short codes like NV or SPF.
export function title(name) {
  return (name || "").toLowerCase().replace(/\b([a-z])([a-z']*)/g, (w, a, b) => (/^(nv|spf|bbq|pk|org)$/.test(w) ? w.toUpperCase() : a.toUpperCase() + b))
    .replace(/\b(And|Or|With|Of|In|The)\b/g, (w, _, i) => (i === 0 ? w : w.toLowerCase()));
}
