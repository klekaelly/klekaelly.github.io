// Starts the dashboard: navigation between pages.

import { $ } from "./core/dom.js";
import { showMessage } from "./ui/components.js";
import { snapshotButton } from "./features/snapshot-button.js";
import { browse } from "./views/browse.js";
import { product } from "./views/product.js";
import { tables } from "./views/store.js";
import { trendsPage } from "./views/trends.js";
import { newShelf } from "./views/shelf.js";

const VIEWS = { browse, new: newShelf, trends: trendsPage, table: tables, product };
const TAB_OF = { product: "browse" };
const ALIASES = { products: "table" };   // older links
const REDRAW_ON_RESIZE = new Set(["table", "trends"]);   // pages with charts sized to the window
let routing = Promise.resolve();
let current = null;
let redrawing = false;   // redrawing the same page for a new width (a phone turned sideways): stay where you were

async function route() {
  const stay = redrawing ? scrollY : null;
  redrawing = false;
  const raw = location.hash.slice(1) || "browse", slash = raw.indexOf("/");
  let tab = slash === -1 ? raw : raw.slice(0, slash);
  const arg = slash === -1 ? "" : decodeURIComponent(raw.slice(slash + 1));
  tab = ALIASES[tab] || tab;
  if (!VIEWS[tab]) tab = "browse";
  current = tab;
  document.querySelectorAll(".tabs a").forEach((a) => a.setAttribute("aria-current", a.dataset.tab === (TAB_OF[tab] || tab) ? "page" : "false"));
  const view = $("view");
  showMessage("");
  try {
    const keepScroll = await VIEWS[tab](view, arg);   // a view that restores its own scroll position returns true
    if (stay !== null) scrollTo(0, stay);
    else if (keepScroll !== true) scrollTo(0, 0);
  } catch (err) {
    view.replaceChildren();
    showMessage(err.message, true);
  }
  window.__routed = (window.__routed || 0) + 1;   // pages drawn so far: tests/browser_smoke.py waits on this
}
const navigate = () => { routing = routing.then(route, route); return routing; };
window.addEventListener("hashchange", navigate);
// Charts are drawn to the page's width, so a new width redraws them. Only the width: on a phone the height
// changes all the time while scrolling (the address bar slides away and back), and redrawing then would
// jump to the top of the page.
let resizeTimer, drawnWidth = innerWidth;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (innerWidth === drawnWidth) return;
    drawnWidth = innerWidth;
    if (REDRAW_ON_RESIZE.has(current)) { redrawing = true; navigate(); }
  }, 300);
});
$("snapshot-slot").replaceChildren(snapshotButton());
navigate();
