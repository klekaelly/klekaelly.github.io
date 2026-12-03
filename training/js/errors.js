// Records uncaught errors so tests/browser_smoke.py can check every page loads cleanly.
// A classic script loaded before the modules, so it also catches errors while they load.
window.__errors = [];
addEventListener("error", (e) => window.__errors.push(String(e.message)));
addEventListener("unhandledrejection", (e) => window.__errors.push(String(e.reason)));
