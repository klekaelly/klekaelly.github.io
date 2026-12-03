// Demo shim: makes an unchanged dashboard front end run as a static page on made-up data.
//
// Loaded as a classic script before the page's own modules, in the portfolio copy only. It
//   - answers the page's reads (fetch "/api/...") from pre-made files in data/ next to the page,
//   - answers writes with the dashboard's own demo handlers (writes.js) or a "not saved" note,
//   - turns other root paths ("/guide.html") into paths next to the page,
//   - freezes the clock at the moment the data was exported, so "this month" and "synced 25 min ago" stay true,
//   - adds the demo banner.
// Configuration: <meta name="demo" content='{"now": ISO time, "home": "/"}'>.
// File names must match demo_name() in portfolio-build/exporters/common.py.

(() => {
  const config = JSON.parse(document.querySelector('meta[name="demo"]').content);

  // Record page errors for the portfolio's browser checks (pages that keep their own list replace this one).
  if (!window.__errors) {
    window.__errors = [];
    addEventListener("error", (e) => window.__errors.push(String(e.message)));
    addEventListener("unhandledrejection", (e) => window.__errors.push(String(e.reason)));
  }
  const NOTE = "This is a demo on made-up data, so changes aren't saved.";

  // --- frozen clock -------------------------------------------------------------------------------
  const RealDate = Date;
  const offset = new RealDate(config.now).getTime() - RealDate.now();
  class DemoDate extends RealDate {
    constructor(...args) { if (args.length) super(...args); else super(RealDate.now() + offset); }
    static now() { return RealDate.now() + offset; }
  }
  window.Date = DemoDate;

  // --- requests -----------------------------------------------------------------------------------
  const base = new URL(".", location.href);  // the folder this page lives in
  const realFetch = window.fetch.bind(window);

  function demoName(apiPath, searchParams) {
    const pairs = [...searchParams].filter(([, v]) => v !== "").sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    const qs = new URLSearchParams(pairs).toString();
    const name = apiPath.replace(/^\/api\//, "").replace(/\//g, "_") + (qs ? `__${qs}` : "");
    return encodeURIComponent(name).replace(/%/g, "~") + ".json";
  }

  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

  async function read(apiPath, searchParams = new URLSearchParams()) {
    const res = await realFetch(new URL(`data/${demoName(apiPath, searchParams)}`, base));
    if (res.ok) return res;
    return json({ error: "The demo has the preset views and one filter at a time. This combination isn't in it." }, 404);
  }

  window.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url, location.href);
    if (url.origin !== location.origin || url.pathname.startsWith(base.pathname)) return realFetch(input, init);
    const method = (init.method || (typeof input === "string" ? "GET" : input.method) || "GET").toUpperCase();
    if (url.pathname.startsWith("/api/")) {
      if (method === "GET" || method === "HEAD") {
        const override = (window.demoReads || {})[url.pathname];
        const local = override ? await override(url.searchParams) : null;
        return local ? json(local) : read(url.pathname, url.searchParams);
      }
      const handler = (window.demoWrites || {})[url.pathname];
      let body = null;
      try { body = init.body ? JSON.parse(init.body) : null; } catch (_) { /* not JSON */ }
      if (handler) return handler({ body, read: async (p, params) => (await read(p, new URLSearchParams(params || {}))).json(), json, NOTE, notify });
      notify(NOTE);
      return json({ ok: false, skipped: true, message: NOTE }, 403);
    }
    // any other root path ("/guide.html", "/files/...") lives next to the page
    return realFetch(new URL(url.pathname.slice(1) + url.search, base), init);
  };

  // --- banner -------------------------------------------------------------------------------------
  let noteTimer = null;
  function notify(text) {
    const el = document.querySelector(".demo-banner .demo-note");
    if (!el) return;
    el.textContent = text;
    el.classList.add("flash");
    clearTimeout(noteTimer);
    noteTimer = setTimeout(() => { el.textContent = el.dataset.rest; el.classList.remove("flash"); }, 4000);
  }

  document.addEventListener("DOMContentLoaded", () => {
    const bar = document.createElement("div");
    bar.className = "demo-banner";
    bar.setAttribute("role", "note");
    const note = document.createElement("span");
    note.className = "demo-note";
    note.dataset.rest = config.banner || "Demo Mode";
    note.textContent = note.dataset.rest;
    const home = document.createElement("a");
    home.href = config.home || "/";
    home.textContent = "Back to the portfolio";
    bar.append(note, home);
    document.body.prepend(bar);
  });
})();
