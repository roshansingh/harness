import assert from "node:assert/strict";
import { test } from "node:test";
import type { ModelStep, Run, ToolStep } from "../src/store.ts";
import { newMessages, runPage, runsPage } from "../src/views.ts";

const at = (seconds: number) => new Date(Date.UTC(2027, 0, 1, 0, 0, seconds));
const model = (input: ModelStep["input"], over: Partial<ModelStep> = {}): ModelStep => ({
  type: "model", stage: "research", model: "m1", input, output: { role: "assistant", content: "done" },
  error: null, tokensIn: 1200, tokensCached: 0, tokensOut: 50, cost: 0.0012, startedAt: at(0), finishedAt: at(5), ...over,
});
const tool: ToolStep = { type: "tool", stage: "research", name: "read_page", args: '{"url":"https://x.test"}', result: "text", failed: false, startedAt: at(5), finishedAt: at(10) };
const run = (over: Partial<Run> = {}): Run => ({
  id: 1, request: "Which lock?", status: "done", error: null, clarifications: null, plan: null, findings: null, sources: null,
  report: null, traceUrl: null, startedAt: at(0), finishedAt: at(10), steps: [], ...over,
});
const say = (role: string, content: string) => ({ role, content });

test("nothing from a web page or a model can run in the page", () => {
  const evil = '<script>alert(1)</script><img src=x onerror="x">';
  const html = runPage(run({ request: evil, report: evil, error: evil, traceUrl: "javascript:alert(1)",
    plan: { goal: evil, questions: [evil] }, clarifications: [{ question: evil, answer: evil }],
    steps: [{ ...tool, result: evil, args: evil, name: evil }, model([say("user", evil)], { error: evil })] }));
  assert.doesNotMatch(html, /<script|<img|javascript:/);
  assert.match(html, /&lt;script&gt;/);
});

test("only messages added since the previous call are shown as new", () => {
  const a = [say("system", "s"), say("user", "u")];
  const b = [...a, say("assistant", "x"), say("tool", "y")];
  assert.equal(newMessages(model(b), model(a)), 2);
  assert.equal(newMessages(model(a), undefined), 0);
  assert.equal(newMessages(model(a, { stage: "report" }), model(a)), 0); // another stage starts afresh
  assert.equal(newMessages(model([say("system", "other")]), model(a)), 0);
});

test("bars show when each step happened", () => {
  const html = runPage(run({ steps: [model([say("user", "u")]), tool] }));
  assert.match(html, /left:0\.0%;width:50\.0%/);
  assert.match(html, /left:50\.0%;width:50\.0%/);
});

test("a run that took no time doesn't break the bars", () => {
  const html = runPage(run({ finishedAt: at(0), steps: [model([], { finishedAt: at(0) })] }));
  assert.doesNotMatch(html, /NaN|Infinity/);
});

test("the list links to each run, and says what to do when empty", () => {
  const html = runsPage([{ id: 3, request: "Locks", status: "failed", startedAt: at(0), finishedAt: at(65), cost: 0.0312, modelCalls: 4, toolCalls: 9 }]);
  assert.match(html, /href="\/runs\/3"/);
  assert.match(html, /\$0\.0312/);
  assert.match(html, /1m 5s/);
  assert.match(runsPage([]), /npm start/);
});

test("the Langfuse link works for a server of your own, without https", () => {
  assert.match(runPage(run({ traceUrl: "http://localhost:3000/project/p/traces/t" })), /href="http:\/\/localhost:3000/);
});

test("a call that was stopped has an unknown cost, not a free one", () => {
  const html = runPage(run({ steps: [model([], { cost: null, output: null, error: "Stopped with Ctrl-C" })] }));
  assert.match(html, /unknown/);
});
