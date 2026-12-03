// What the Trader Joe's demo does when the page tries to change something (see shim/demo.js).
// "Show me something new" moves through the saved sets of AI write-ups; a shelf-placement correction isn't saved.

window.demoWrites = {
  "/api/insights/next": async ({ read, json }) => {
    const n = (Number(sessionStorage.getItem("demo.tj.insights") || "1") % 5) + 1;
    sessionStorage.setItem("demo.tj.insights", String(n));
    return json(await read("/api/insights", { set: n }));
  },
  "/api/temperature": async ({ json, notify, NOTE }) => {
    notify(NOTE);
    return json({ ok: true });
  },
};
