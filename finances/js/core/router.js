// Hash-based navigation between tabs (#overview, #category/<id>, #transactions/<filters>…).

import { $ } from "./dom.js";
import { showMessage } from "../ui/components.js";

export function txHash(params) {
  const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ""));
  return "#transactions/" + new URLSearchParams(clean).toString();
}
export function go(hash) {
  if (location.hash === hash) route(); else location.hash = hash;
}
let views = {}, needsData = new Set(), prepare = async () => true, beforeDataView = async () => {}, afterRender = () => {};
let routing = Promise.resolve();

export function startRouter(options) {
  ({ views, needsData, prepare, beforeDataView, afterRender } = options);
  window.addEventListener("hashchange", route);
  return route();
}

export function route() {
  routing = routing.then(doRoute, doRoute);
  return routing;
}

async function doRoute() {
  const raw = location.hash.slice(1) || "overview";
  const slash = raw.indexOf("/");
  let tab = slash === -1 ? raw : raw.slice(0, slash);
  const arg = slash === -1 ? "" : decodeURIComponent(raw.slice(slash + 1));
  if (!views[tab]) tab = "overview";

  try {
    const hasData = await prepare();
    const showView = hasData || !needsData.has(tab);  // e.g. the guide works even before the first sync
    $("empty").hidden = showView;
    document.querySelectorAll(".tabs a").forEach((a) => a.setAttribute("aria-current", a.dataset.tab === tab ? "page" : "false"));
    document.querySelectorAll(".view").forEach((v) => { v.hidden = !showView || v.id !== `view-${tab}`; });
    if (!needsData.has(tab)) {
      await views[tab](arg || undefined);
    } else if (hasData) {
      await beforeDataView();
      await views[tab](tab === "transactions" ? arg : arg || undefined);
    }
    afterRender();
  } catch (err) {
    showMessage(err.message, true);
  }
}
