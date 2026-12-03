// Ask: questions about your data in plain English, answered by an AI model, each with its source.
// Questions run as background jobs on the server (seconds on the desktop's model, 30–60 s on the laptop's); this page polls for progress.

import { api, post } from "../core/api.js";
import { h, storageGet, storageSet } from "../core/dom.js";
import { calc, card, cardHead } from "../ui/components.js";

const KEY = "ask_conversation";
const EXAMPLES = [
  "What was my longest run this year?",
  "Did I sleep better in September or October?",
  "How many miles did I ride each month this year?",
  "What's my best 20 minute power?",
  "How does heat affect my running?",
  "Which day of the week do I train the most?",
];
let conversation = storageGet(KEY, []);
let busy = false;

function sourceBlock(r) {
  const idCol = r.columns.findIndex((c) => c === "id" || c === "activity_id");
  const table = r.columns.length ? h("div", { class: "table-wrap" }, h("table", { class: "ask-table" },
    h("thead", {}, h("tr", {}, r.columns.map((c) => h("th", {}, c)))),
    h("tbody", {}, r.rows.slice(0, 50).map((row) => h("tr", {}, row.map((v, i) =>
      h("td", {}, i === idCol && v ? h("a", { href: `#activity/${v}` }, "open") : v == null ? "—" : String(v)))))))) : null;
  return h("details", { class: "ask-source" },
    h("summary", {}, `Source: ${r.rows.length}${r.truncated ? "+" : ""} row${r.rows.length === 1 ? "" : "s"} from your data`),
    r.how ? h("p", { class: "small" }, h("strong", {}, "How it was looked up: "), r.how) : null,
    r.sql ? h("pre", { class: "ask-sql" }, r.sql) : null,
    table,
    r.rows.length > 50 ? h("p", { class: "muted small" }, `First 50 of ${r.rows.length} rows shown.`) : null);
}

function answerBlock(turn) {
  const r = turn.result;
  if (turn.error) return h("p", { class: "warn-text" }, turn.error);
  if (!r) return h("p", { class: "muted ask-working" }, h("span", { class: "spinner", "aria-hidden": "true" }), turn.step || "Thinking…");
  const links = r.links && r.links.length
    ? h("p", { class: "small ask-links" }, "Open: ", r.links.flatMap((l, i) => [i ? ", " : "", h("a", { href: `#activity/${l.id}` }, l.label)]))
    : null;
  return [
    h("p", { class: "ask-answer" }, r.answer),
    h("p", { class: "ask-badges" },
      r.checked && r.rows.length ? h("span", { class: "ask-badge ok", title: "Every number in the AI's answer matches the results below" }, "numbers checked") : null,
      r.written_by === "template" ? h("span", { class: "ask-badge ok", title: "The AI's wording didn't match the numbers, so this sentence was written straight from the results" }, "written from the data") : null,
      !r.certain ? h("span", { class: "ask-badge warn", title: "The AI wrote its own query; check the rows below" }, "custom query: less certain") : null,
      turn.seconds ? h("span", { class: "muted small" }, `${turn.seconds} s`) : null),
    links,
    r.columns.length ? sourceBlock(r) : null,
  ];
}

function render(log) {
  log.replaceChildren(...conversation.map((turn) => h("div", { class: "ask-turn" },
    h("p", { class: "ask-question" }, turn.question),
    h("div", { class: "ask-reply" }, answerBlock(turn)))));
  log.lastElementChild?.scrollIntoView({ block: "nearest" });
}

async function ask(question, log, input, button) {
  if (busy || !question.trim()) return;
  busy = true; button.disabled = true;
  const history = conversation.filter((t) => t.result).slice(-3).map((t) => ({ question: t.question, answer: t.result.answer, plan: t.result.plan }));
  const turn = { question: question.trim(), step: "Sending…" };
  conversation.push(turn);
  input.value = "";
  render(log);
  try {
    const started = await post("/api/ask", { question: turn.question, history });
    if (!started.id) throw new Error(started.error || "The question couldn't be sent.");
    for (;;) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      const job = await api(`/api/ask/${started.id}`);
      if (job.state === "done") { turn.result = job.result; turn.seconds = job.seconds; break; }
      if (job.state === "failed") throw new Error(job.error);
      turn.step = job.step;
      if (document.body.contains(log)) render(log);
    }
  } catch (err) {
    turn.error = err.message;
  } finally {
    busy = false; button.disabled = false;
    conversation = conversation.slice(-20);
    storageSet(KEY, conversation.filter((t) => t.result || t.error));
    if (document.body.contains(log)) render(log);
  }
}

export async function askView(view) {
  const log = h("div", { class: "ask-log", "aria-live": "polite" });
  const input = h("input", { type: "text", class: "ask-input", placeholder: "Pick an example question above", maxlength: "500" });
  const button = h("button", { type: "submit", class: "primary", disabled: busy ? "" : null }, "Ask");
  const form = h("form", { class: "ask-form" }, input, button);
  form.addEventListener("submit", (e) => { e.preventDefault(); ask(input.value, log, input, button); });
  const clear = h("button", { type: "button", onclick: () => { conversation = []; storageSet(KEY, []); render(log); } }, "Clear");
  view.replaceChildren(card(
    cardHead(["Ask your data", calc()],
      "Answered by an AI model from the training data. Each answer shows where its numbers came from. " +
      "This demo answers the example questions.", clear),
    h("div", { class: "ask-examples" }, EXAMPLES.map((q) =>
      h("button", { type: "button", class: "chip", onclick: () => ask(q, log, input, button) }, q))),
    log, form));
  render(log);
  input.focus();
}
