// How it works tab (static content from guide.html).

import { $, h } from "../core/dom.js";

export async function renderGuide(section) {
  const view = $("view-guide");
  if (!view.dataset.loaded) {
    const res = await fetch("/guide.html");
    if (!res.ok) throw new Error(`Guide failed to load (${res.status})`);
    view.innerHTML = await res.text();  // trusted: a static file served by this app
    view.dataset.loaded = "1";
    const toc = $("guide-toc");
    toc.replaceChildren(...[...view.querySelectorAll("section.guide")].map((s) =>
      h("a", { href: `#guide/${s.id}` }, s.querySelector("h2").textContent)));
  }
  const target = section && document.getElementById(section);
  if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
  else window.scrollTo(0, 0);
}
