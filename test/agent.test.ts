// The whole agent loop, with a pretend model and a pretend web.
import assert from "node:assert/strict";
import { afterEach, mock, test } from "node:test";
import { research } from "../src/agent.ts";
import { config } from "../src/config.ts";

type Call = [name: string, args: object];
type Sent = { messages: { role: string; content: string }[]; tools?: { function: { name: string } }[]; tool_choice?: string };

// `reply` gets each request, and answers with text or with the tools it wants.
function pretend(reply: (sent: Sent, turn: number) => string | Call[]) {
  const sent: Sent[] = [];
  mock.method(globalThis, "fetch", async (url: string, init: { body: string }) => {
    const body = JSON.parse(init.body);
    if (url.includes("/fetch")) return Response.json({ results: [{ title: "T", content: `About ${body.urls[0]}. It works.` }] });
    if (url.includes("/search")) return Response.json({ results: [] });
    sent.push(structuredClone(body));
    const answer = reply(body, sent.length);
    const message = typeof answer === "string" ? { content: answer }
      : { content: "", tool_calls: answer.map(([name, args], i) => ({ id: `c${i}`, type: "function", function: { name, arguments: JSON.stringify(args) } })) };
    return Response.json({ choices: [{ message, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1, cost: 0 } });
  });
  return sent;
}
afterEach(() => mock.restoreAll());

const plan = { goal: "g", questions: ["q"] };
const readA: Call = ["read_page", { url: "https://a.test" }];
const readB: Call = ["read_page", { url: "https://b.test" }];
const quote = (page: number): Call => ["save_quote", { page, from: 2, to: 2, claim: "It works." }];
const toolsIn = (s: Sent) => s.tools?.map((t) => t.function.name);
const last = (s: Sent) => s.messages.at(-1)!.content;

test("returns the findings, the pages read and the quotes saved", async () => {
  const sent = pretend((_s, turn) => [[readA], [quote(1)], "findings"][turn - 1] as string | Call[]);
  const result = await research(plan);
  assert.equal(result.findings, "findings");
  assert.deepEqual(result.sources, ["https://a.test"]);
  assert.deepEqual(result.quotes.map((q) => [q.text, q.url, q.title]), [["It works.", "https://a.test", "T"]]);
  assert.equal(sent.length, 3); // every page has a quote, so no reminder was needed
});

test("finishing with pages that have no quotes gets one reminder, naming them", async () => {
  const sent = pretend((_s, turn) => [[readA, readB], [quote(1)], "too early", [quote(2)], "findings"][turn - 1] as string | Call[]);
  const result = await research(plan);
  assert.equal(result.findings, "findings");
  assert.deepEqual(result.quotes.map((q) => q.page), [1, 2]);
  assert.match(last(sent[3]), /no quotes? yet: 2\b/);
  assert.match(last(sent[3]), /opened pages 1 to 2\b/); // or it tries to quote search results
  assert.deepEqual(toolsIn(sent[3]), ["save_quote"]); // nothing else to get distracted by
});

test("it's only asked once, in case a page has nothing worth quoting", async () => {
  const sent = pretend((_s, turn) => (turn === 1 ? [readA] : "nothing useful here"));
  assert.equal((await research(plan)).findings, "nothing useful here");
  assert.equal(sent.length, 3);
});

test("a model that never stops still gets a turn to save quotes, then one to write", async () => {
  const sent = pretend((s, turn) => {
    if (s.tool_choice === "none") return "findings";
    return toolsIn(s)?.length === 1 ? [quote(turn - 1)] : [readA]; // reads until the end
  });
  const result = await research(plan);
  assert.equal(sent.length, config.MAX_TURNS);
  assert.deepEqual(toolsIn(sent.at(-2)!), ["save_quote"]);
  assert.equal(result.quotes.length, 1); // from the page it read just before
});

test("no pages, no reminder", async () => {
  const sent = pretend(() => "I know this already");
  await research(plan);
  assert.equal(sent.length, 1);
});

test("pages read after an early reminder get their turn too", async () => {
  const sent = pretend((s, turn) => {
    if (s.tool_choice === "none") return "findings";
    if (turn === 2 || turn === 3) return turn === 2 ? "too early" : [quote(1)];
    return toolsIn(s)?.length === 1 ? [quote(turn - 3)] : [readA];
  });
  const result = await research(plan);
  assert.deepEqual(toolsIn(sent.at(-2)!), ["save_quote"]);
  assert.equal(result.quotes.length, 2);
});

// --- Nothing the agent found should get lost ---

test("answering the reminder with a remark doesn't replace the findings", async () => {
  const sent = pretend((_s, turn) => [[readA, readB], [quote(1)], "the real findings [1]", "Nothing more to quote."][turn - 1] as string | Call[]);
  assert.equal((await research(plan)).findings, "the real findings [1]");
  assert.equal(sent.length, 4);
});

test("a remark in the saving turn before the last still leaves the last turn for writing up", async () => {
  const sent = pretend((s) => {
    if (s.tool_choice === "none") return "the real findings";
    return toolsIn(s)?.length === 1 ? "All quoted." : [readA];
  });
  assert.equal((await research(plan)).findings, "the real findings");
  assert.equal(sent.length, config.MAX_TURNS);
});

test("after an early reminder, the model is asked to write its findings again", async () => {
  const sent = pretend((_s, turn) => [[readA], "too early", [quote(1)], "findings [1]"][turn - 1] as string | Call[]);
  assert.equal((await research(plan)).findings, "findings [1]");
  assert.match(last(sent[3]), /write your findings again, in full/);
});

test("pages read after a reminder get a reminder of their own", async () => {
  const sent = pretend((_s, turn) => [[readA], "too early", [quote(1)], [readB], "too early again", [quote(2)], "findings"][turn - 1] as string | Call[]);
  const result = await research(plan);
  assert.deepEqual(result.quotes.map((q) => q.page), [1, 2]);
  assert.match(last(sent[5]), /no quotes yet: 2\b/);
});

test("if no quote could be saved, the reminder comes again", async () => {
  const sent = pretend((_s, turn) => [[readA], "too early", [quote(9)], "too early again", [quote(1)], "findings"][turn - 1] as string | Call[]);
  assert.equal((await research(plan)).quotes.length, 1);
  assert.deepEqual(toolsIn(sent[4]), ["save_quote"]);
});

test("a page that couldn't be quoted any more isn't read", async () => {
  const search: Call = ["search", { query: "q" }];
  const sent = pretend((s) => (s.tool_choice === "none" ? "found nothing" : [search]));
  assert.equal((await research(plan)).findings, "found nothing");
  assert.equal(sent.length, config.MAX_TURNS - 1); // the turn for saving quotes would have nothing to save
});

test("a tool that isn't offered in a turn isn't run, even if the model asks for it", async () => {
  const sent = pretend((_s, turn) => [[readA], "too early", [readB, quote(1)], "findings"][turn - 1] as string | Call[]);
  const result = await research(plan);
  assert.deepEqual(result.sources, ["https://a.test"]);
  assert.equal(result.quotes.length, 1);
  assert.match(sent[3].messages.find((m) => m.role === "tool" && /^Error/.test(m.content))!.content, /read_page isn't available.*save_quote/);
});

test("a model that only searches is made to open pages while there's time to quote them", async () => {
  const search: Call = ["search", { query: "q" }];
  const sent = pretend((s) => {
    if (s.tool_choice === "none") return "findings";
    const tools = toolsIn(s)!;
    return tools.length > 1 ? [search] : tools[0] === "read_page" ? [readA] : [quote(1)];
  });
  assert.equal((await research(plan)).quotes.length, 1);
  assert.deepEqual(toolsIn(sent.at(-3)!), ["read_page"]);
  assert.match(last(sent.at(-3)!), /last chance to open pages/);
});
