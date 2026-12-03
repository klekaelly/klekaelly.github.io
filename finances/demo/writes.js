// What the Finances demo does when the page tries to change something (see shim/demo.js).
// Settings, including the $ | Hours toggle, work for this visit only; everything else shows the demo note.

window.demoWrites = {
  "/api/settings": async ({ body, read, json }) => {
    const saved = JSON.parse(sessionStorage.getItem("demo.finances.settings") || "null") || await read("/api/settings");
    const next = { ...saved, ...(body || {}) };
    sessionStorage.setItem("demo.finances.settings", JSON.stringify(next));
    return json(next);
  },
  "/api/sync": async ({ json, NOTE }) => json({ ok: false, skipped: true, message: NOTE }),
  "/api/exclusions": async ({ read, json, notify, NOTE }) => {
    notify(NOTE);
    const status = await read("/api/status");
    return json({ exclusions: status.exclusions });
  },
  "/api/alerts/dismiss": async ({ read, json, notify, NOTE }) => {
    notify(NOTE);
    return json(await read("/api/alerts"));
  },
};

// A settings change made on this visit survives reloading the page.
window.demoReads = {
  "/api/settings": async () => JSON.parse(sessionStorage.getItem("demo.finances.settings") || "null"),
};
