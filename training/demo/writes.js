// What the Training demo does when the page asks for something the static site can't compute (see shim/demo.js).
// The activity log is searched, filtered, sorted and paged here, over the full list; "Show me something new" moves
// through saved sets; Ask answers its example questions; race-plan changes other than the start time aren't saved.

(() => {
  let all = null;
  const SORTABLE = new Set(["start_local", "distance", "duration", "elevation_gain", "avg_hr", "avg_power", "training_load", "avg_speed", "name"]);

  // Same rules as activity_list() in the dashboard's src/activities.py
  function listing(data, p) {
    const q = (p.get("q") || "").toLowerCase();
    let rows = data.rows.filter((r) =>
      (!q || (r.name || "").toLowerCase().includes(q) || (r.type_key || "").toLowerCase().includes(q)) &&
      (!p.get("sport") || r.sport === p.get("sport")) && (!p.get("type_key") || r.type_key === p.get("type_key")) &&
      (!p.get("from") || r.start_local >= p.get("from")) && (!p.get("to") || r.start_local.slice(0, 10) <= p.get("to")));
    const [col, dir] = (p.get("sort") || "start_local_desc").split(/_(?=asc$|desc$)/);
    const key = SORTABLE.has(col) && (dir === "asc" || dir === "desc") ? col : "start_local";
    const sign = key === col && dir === "asc" ? 1 : -1;
    rows = [...rows].sort((a, b) => {
      const x = a[key], y = b[key];
      if (x !== y) {
        if (x == null) return 1;
        if (y == null) return -1;
        return (x < y ? -1 : 1) * sign;
      }
      return a.start_local < b.start_local ? 1 : a.start_local > b.start_local ? -1 : 0;
    });
    const limit = Math.max(1, Math.min(Number(p.get("limit")) || 50, 200)), offset = Math.max(0, Number(p.get("offset")) || 0);
    const sum = (k) => rows.reduce((s, r) => s + (r[k] || 0), 0);
    return { count: rows.length, distance: sum("distance"), duration: sum("duration"), load: sum("training_load"),
             limit, offset, types: data.types, rows: rows.slice(offset, offset + limit) };
  }

  async function full() {
    if (!all) {
      const res = await fetch(new URL("data/activities__all~3D1.json", new URL(".", location.href)));
      all = await res.json();
    }
    return all;
  }

  window.demoReads = {
    "/api/activities": async (params) => listing(await full(), params || new URLSearchParams()),
  };

  const cycle = (deck) => async ({ read, json }) => {
    const key = `demo.training.${deck}`, n = (Number(sessionStorage.getItem(key) || "1") % 5) + 1;
    sessionStorage.setItem(key, String(n));
    return json(await read(`/api/${deck}`, { set: n }));
  };

  window.demoWrites = {
    "/api/insights/next": cycle("insights"),
    "/api/suggestions/next": cycle("suggestions"),
    "/api/ask": async ({ body, read, json }) => {
      const examples = await read("/api/ask/examples");
      const id = examples[((body && body.question) || "").trim()];
      return json(id ? { id } : { error: "This demo answers the example questions above." });
    },
    "/api/raceplan/settings": async ({ body, read, json, notify, NOTE }) => {
      const page = await read("/api/raceplan");
      const changed = Object.keys(body || {}).filter((k) => JSON.stringify(body[k]) !== JSON.stringify(page.settings[k]));
      if (changed.length === 1 && changed[0] === "start") {   // the start time only moves the clock times
        return json({ ...page, settings: { ...page.settings, start: body.start }, effective: { ...page.effective, start: body.start } });
      }
      notify(NOTE);
      return json(page);
    },
    "/api/raceplan/course": async ({ read, json, notify, NOTE }) => { notify(NOTE); return json(await read("/api/raceplan")); },
    "/api/sync": async ({ json }) => json({ ok: true, message: "Up to date." }),
  };
})();
