// Turns runs into web pages. Just text in, text out.
// Pages and models can contain anything, so `html` escapes every value you put into it.
import type { ModelStep, Run, RunSummary, Step } from "./store.ts";

class Html {
  text: string;
  constructor(text: string) {
    this.text = text;
  }
}

function html(parts: TemplateStringsArray, ...values: unknown[]): Html {
  return new Html(parts.reduce((all, part, i) => all + toText(values[i - 1]) + part));
}

function toText(value: unknown): string {
  if (value instanceof Html) return value.text;
  if (Array.isArray(value)) return value.map(toText).join("");
  if (value === undefined || value === null || value === false) return "";
  return String(value).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`).replaceAll("&#60;", "&lt;").replaceAll("&#62;", "&gt;");
}

// --- Pages ---

export function runsPage(runs: RunSummary[]): string {
  if (runs.length === 0) {
    return page("Runs", html`<h1>Runs</h1><p>No runs yet. Start one with <code>npm start</code>, then reload this page.</p>`);
  }
  return page("Runs", html`
    <h1>Runs</h1>
    <div class="scroll"><table>
      <thead><tr><th>Question</th><th>Status</th><th>Started</th><th class="n">Time</th><th class="n">Model calls</th><th class="n">Tool calls</th><th class="n">Cost</th></tr></thead>
      <tbody>${runs.map((run) => html`<tr>
        <td><a href="/runs/${run.id}">${run.request}</a></td>
        <td>${badge(run.status)}</td>
        <td class="when">${when(run.startedAt)}</td>
        <td class="n">${run.finishedAt && duration(run.startedAt, run.finishedAt)}</td>
        <td class="n">${run.modelCalls}</td><td class="n">${run.toolCalls}</td><td class="n">${dollars(run.cost)}</td>
      </tr>`)}</tbody>
    </table></div>`);
}

export function runPage(run: Run): string {
  const models = run.steps.filter((s) => s.type === "model");
  const sum = (pick: (m: ModelStep) => number | null) => models.reduce((total, m) => total + (pick(m) ?? 0), 0);
  const end = run.finishedAt ?? run.steps.reduce((last, s) => (s.finishedAt > last ? s.finishedAt : last), run.startedAt);

  return page(run.request, html`
    <p><a href="/">All runs</a></p>
    <h1>${run.request}</h1>
    <p class="facts">
      ${badge(run.status)}
      <span>${when(run.startedAt)}</span>
      <span>${duration(run.startedAt, end)}</span>
      <span>${dollars(sum((m) => m.cost))}</span>
      <span>${count(sum((m) => m.tokensIn))} tokens in, ${count(sum((m) => m.tokensCached))} of them cached</span>
      <span>${count(sum((m) => m.tokensOut))} tokens out</span>
      ${/^https?:\/\//.test(run.traceUrl ?? "") && html`<a href="${run.traceUrl}" rel="noreferrer">Open in Langfuse</a>`}
    </p>
    ${run.status === "running" && html`<p class="note">Still running, or closed before it could finish. Reload to see new steps.</p>`}
    ${run.error && html`<p class="note bad">${run.error}</p>`}

    <h2>What happened</h2>
    <p class="key"><span class="dot model"></span>Model <span class="dot tool"></span>Tool <span class="dot failed"></span>Failed
      <span class="hint">Bars show when each step ran. Gaps are usually us waiting for you. Select a step to open it.</span></p>
    ${stages(run.steps).map(({ name, steps }) => html`<section><h3>${name}</h3>${steps.map(({ step, previous }) => stepRow(step, previous, run.startedAt, end))}</section>`)}
    ${run.steps.length === 0 && html`<p>No steps yet.</p>`}

    <h2>What it produced</h2>
    ${run.clarifications && block("Your answers", html`<dl>${run.clarifications.map((c) => html`<dt>${c.question}</dt><dd>${c.answer}</dd>`)}</dl>`)}
    ${run.plan && block("Plan", html`<p>${run.plan.goal}</p><ol>${run.plan.questions.map((q) => html`<li>${q}</li>`)}</ol>`)}
    ${run.sources && block(`Pages read (${run.sources.length})`, html`<ol>${run.sources.map((s) => html`<li>${s}</li>`)}</ol>`)}
    ${run.quotes.length > 0 && block(`Quotes (${run.quotes.length})`, html`<ol>${run.quotes.map(quoteItem)}</ol>`)}
    ${run.findings && block("Findings", pre(run.findings))}
    ${run.report && block("Report", html`<pre>${withCitations(run.report, run.quotes)}</pre>`, true)}
    ${!run.clarifications && !run.plan && html`<p>Nothing yet.</p>`}`);
}

// --- Parts of a page ---

// Steps in the order they happened, each with the model call before it.
function stages(steps: Step[]) {
  const result: { name: string; steps: { step: Step; previous?: ModelStep }[] }[] = [];
  let previous: ModelStep | undefined;
  for (const step of steps) {
    if (result.at(-1)?.name !== step.stage) result.push({ name: step.stage, steps: [] });
    result.at(-1)!.steps.push({ step, previous });
    if (step.type === "model") previous = step;
  }
  return result;
}

// Every call resends the whole conversation. This says where the new part starts.
export function newMessages(call: ModelStep, previous: ModelStep | undefined): number {
  if (!previous || previous.stage !== call.stage) return 0;
  const same = previous.input.every((message, i) => JSON.stringify(message) === JSON.stringify(call.input[i]));
  return same ? previous.input.length : 0;
}

function stepRow(step: Step, previous: ModelStep | undefined, start: Date, end: Date): Html {
  const total = Math.max(end.getTime() - start.getTime(), 1);
  const percent = (ms: number) => `${Math.min(Math.max((ms / total) * 100, 0), 100).toFixed(1)}%`;
  const bar = `left:${percent(step.startedAt.getTime() - start.getTime())};width:${percent(step.finishedAt.getTime() - step.startedAt.getTime())}`;
  const failed = step.type === "tool" ? step.failed : step.error !== null;

  return html`<details class="step">
    <summary>
      <span class="name">${step.type === "tool" ? html`${step.name} <span class="arg">${mainArgument(step.args)}</span>` : describeReply(step)}</span>
      <span class="track"><span class="bar ${step.type} ${failed && "failed"}" style="${bar}"></span></span>
      <span class="n">${duration(step.startedAt, step.finishedAt)}</span>
      <span class="n">${step.type === "model" && (step.cost === null ? "unknown" : dollars(step.cost))}</span>
    </summary>
    <div class="inside">${step.type === "tool" ? html`${titled("Asked for", step.args)}${titled("Got back", step.result)}` : modelDetails(step, previous)}</div>
  </details>`;
}

function modelDetails(step: ModelStep, previous: ModelStep | undefined): Html {
  const from = newMessages(step, previous);
  return html`
    <p class="facts"><span>${step.model}</span><span>${count(step.tokensIn ?? 0)} tokens in, ${count(step.tokensCached ?? 0)} cached</span><span>${count(step.tokensOut ?? 0)} tokens out</span></p>
    ${step.error && html`<p class="note bad">${step.error}</p>`}
    ${from > 0 && html`<details><summary>${from} messages sent before, and sent again</summary>${step.input.slice(0, from).map(message)}</details>`}
    ${step.input.slice(from).map(message)}
    ${step.output !== null && message({ ...(step.output as object), role: "reply" } as ModelStep["input"][number])}`;
}

function message({ role, content, tool_calls }: ModelStep["input"][number]): Html {
  const calls = (tool_calls as { function: { name: string; arguments: string } }[] | undefined) ?? [];
  return html`${content && titled(role, content)}${calls.map((c) => titled(`${role} asks for ${c.function.name}`, c.function.arguments))}`;
}

function describeReply(step: ModelStep): string {
  if (step.error !== null) return "Model call failed";
  const tools = ((step.output as { tool_calls?: unknown[] } | null)?.tool_calls ?? []).length;
  return tools > 0 ? `Model asks for ${tools} ${tools === 1 ? "tool" : "tools"}` : "Model answers";
}

// The search words or the address, which is what you want to see at a glance.
function mainArgument(args: string): string {
  try {
    return String(Object.values(JSON.parse(args))[0] ?? "");
  } catch {
    return args;
  }
}

// The claim is the model's. The words are the page's.
const quoteItem = ({ number, claim, text, url, title }: Run["quotes"][number]) => html`<li value="${number}" class="quote">
  ${claim}<blockquote>${text}</blockquote>
  ${/^https?:\/\//.test(url) ? html`<a href="${url}" rel="noreferrer">${title || url}</a>` : title || url}</li>`;

// Turns the report's citations into links that show the quote when you point at them.
function withCitations(report: string, quotes: Run["quotes"]): unknown[] {
  return report.split(/(\[\[\d+\]\]\(<[^>]*>\))/).map((part) => {
    const n = part.match(/^\[\[(\d+)\]\]\(</)?.[1];
    if (!n) return part;
    const quote = quotes.find((q) => q.number === Number(n));
    if (!quote || !/^https?:\/\//.test(quote.url)) return `[${n}]`;
    return html`<a href="${quote.url}" title="${quote.text}" rel="noreferrer">[${n}]</a>`;
  });
}

const pre = (text: string) => html`<pre>${text}</pre>`;
const titled = (title: string, text: string) => html`<h4>${title}</h4>${pre(text)}`;
const block = (title: string, body: Html, open = false) => html`<details class="block" ${open && "open"}><summary>${title}</summary>${body}</details>`;
const badge = (status: string) => html`<span class="status ${status}">${status}</span>`;
const dollars = (amount: number) => `$${amount.toFixed(4)}`;
const count = (n: number) => n.toLocaleString("en");
const when = (date: Date) => date.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function duration(start: Date, end: Date): string {
  const seconds = (end.getTime() - start.getTime()) / 1000;
  if (seconds < 10) return `${seconds.toFixed(1)}s`;
  return seconds < 60 ? `${Math.round(seconds)}s` : `${Math.floor(Math.round(seconds) / 60)}m ${Math.round(seconds) % 60}s`;
}

export function page(title: string, body: Html): string {
  return html`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><style>${new Html(CSS)}</style></head>
<body><main>${body}</main></body></html>`.text;
}

const CSS = `
:root { --ink:#17252e; --soft:#5b6b75; --line:#d5dde1; --wash:#eef3f5; --model:#3558b8; --tool:#15877a; --failed:#c0343d; --link:#3558b8; color-scheme:light }
* { box-sizing:border-box }
body { margin:0; color:var(--ink); background:#fff; font:16px/1.5 "Avenir Next","Segoe UI",system-ui,sans-serif }
main { max-width:1120px; margin:0 auto; padding:32px 24px 96px }
h1 { font-size:28px; line-height:1.25; font-weight:600; max-width:32em; margin:8px 0 16px; overflow-wrap:anywhere }
h2 { font-size:20px; font-weight:600; margin:48px 0 8px }
h3 { font-size:16px; font-weight:600; margin:24px 0 4px; text-transform:capitalize }
h4 { font-size:14px; font-weight:600; margin:16px 0 4px; color:var(--soft) }
a { color:var(--link) } a:focus-visible, summary:focus-visible { outline:3px solid var(--model); outline-offset:2px }
.facts { display:flex; flex-wrap:wrap; gap:4px 24px; color:var(--soft); margin:0 0 8px }
.n { text-align:right; font-variant-numeric:tabular-nums; white-space:nowrap } .when { white-space:nowrap }
.scroll { overflow-x:auto } table { border-collapse:collapse; width:100% }
th { text-align:left; font-weight:600; font-size:14px; color:var(--soft) } th.n { text-align:right }
th,td { padding:10px 16px 10px 0; border-bottom:1px solid var(--line); vertical-align:top }
.status { font-weight:600 } .status.done { color:var(--tool) } .status.failed { color:var(--failed) } .status.running { color:var(--model) }
.note { background:var(--wash); padding:10px 14px; border-radius:6px; overflow-wrap:anywhere } .note.bad { background:#fbecec; color:#8d1f27 }
.key { font-size:14px; color:var(--soft); margin:0 } .hint { margin-left:16px }
.dot { display:inline-block; width:10px; height:10px; border-radius:5px; margin:0 6px 0 12px } .dot:first-child { margin-left:0 }
.dot.model,.bar.model { background:var(--model) } .dot.tool,.bar.tool { background:var(--tool) } .dot.failed,.bar.failed { background:var(--failed) }
.step { border-bottom:1px solid var(--line) }
.step > summary { display:grid; grid-template-columns:minmax(0,5fr) minmax(0,6fr) 64px 64px; gap:16px; align-items:center; padding:7px 4px; cursor:pointer; list-style:none }
.step > summary::-webkit-details-marker { display:none }
.step > summary:hover, .step[open] > summary { background:var(--wash) }
.name { white-space:nowrap; overflow:hidden; text-overflow:ellipsis } .arg { color:var(--soft) }
.track { position:relative; height:12px } .bar { position:absolute; top:0; height:12px; min-width:3px; border-radius:3px }
.inside { padding:8px 4px 24px 24px } details details summary, .block > summary { cursor:pointer; color:var(--link) }
.block { padding:8px 0 } .block > summary { font-weight:600 }
pre { margin:0; padding:12px 14px; background:var(--wash); border-radius:6px; font:13px/1.55 ui-monospace,Menlo,Consolas,monospace; white-space:pre-wrap; overflow-wrap:anywhere; max-height:420px; overflow-y:auto }
.block pre { max-height:none } li { overflow-wrap:anywhere } .quote { margin-bottom:20px }
blockquote { margin:4px 0; padding-left:14px; border-left:3px solid var(--tool); white-space:pre-wrap; color:var(--soft) } dt { font-weight:600; margin-top:8px } dd { margin:0 } dl,.block ol,.block p { max-width:75ch }
@media (max-width:640px) { .step > summary { grid-template-columns:minmax(0,1fr) 60px 56px; gap:4px 8px } .track { grid-column:1/-1; grid-row:2 } .hint { display:block; margin:4px 0 0 } }
`;
