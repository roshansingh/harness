// These use the real database, in a schema of their own that's deleted afterwards.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import postgres from "postgres";
import { migrate } from "../src/db.ts";
import { finishRun, listRuns, loadRun, saveModelCall, savePage, saveQuote, saveToolCall, startRun, updateRun } from "../src/store.ts";

const url = process.env.DATABASE_URL!;
const schema = `test_${process.pid}`;
const admin = postgres(url, { max: 1 });
const sql = postgres(url, { max: 2, onnotice: () => {}, connection: { search_path: schema } });

before(async () => {
  await admin`create schema ${admin(schema)}`;
  await migrate(sql);
});
after(async () => {
  await sql.end();
  await admin`drop schema ${admin(schema)} cascade`;
  await admin.end();
});

const at = (seconds: number) => new Date(Date.UTC(2027, 0, 1, 0, 0, seconds));
const modelCall = {
  stage: "research", model: "m1", input: [{ role: "user", content: "hi" }], output: { role: "assistant", content: "yo" },
  tokensIn: 10, tokensCached: 4, tokensOut: 5, cost: 0.0025, startedAt: at(1), finishedAt: at(3),
};
const toolCall = { stage: "research", name: "search", args: '{"query":"x"}', result: "1. A page", failed: false, startedAt: at(3), finishedAt: at(4) };

test("migrating twice changes nothing", async () => {
  await migrate(sql);
  assert.deepEqual((await sql`select name from migrations order by name`).map((m) => m.name), ["001-runs.sql", "002-quotes.sql"]);
});

test("a run is saved with its steps, and comes back in order", async () => {
  const id = await startRun(sql, "Which lock?", "https://trace.test/1");
  await saveToolCall(sql, id, toolCall);
  await saveModelCall(sql, id, modelCall);
  await updateRun(sql, id, { plan: { goal: "g", questions: ["q"] } });
  await updateRun(sql, id, { report: "# Locks" }); // doesn't wipe the plan
  await finishRun(sql, id);

  const run = (await loadRun(sql, id))!;
  assert.equal(run.status, "done");
  assert.equal(run.request, "Which lock?");
  assert.equal(run.traceUrl, "https://trace.test/1");
  assert.deepEqual(run.plan, { goal: "g", questions: ["q"] });
  assert.equal(run.report, "# Locks");
  assert.deepEqual(run.steps.map((s) => s.type), ["model", "tool"]);
  const [model] = run.steps;
  assert.ok(model.type === "model");
  assert.deepEqual(model.input, modelCall.input);
  assert.equal(model.cost, 0.0025);
});

test("a failed run keeps its error", async () => {
  const id = await startRun(sql, "r");
  await finishRun(sql, id, "the network went away");
  const run = (await loadRun(sql, id))!;
  assert.equal(run.status, "failed");
  assert.equal(run.error, "the network went away");
});

test("the list is newest first, with totals that aren't doubled by joining two tables", async () => {
  const id = await startRun(sql, "totals");
  await saveModelCall(sql, id, modelCall);
  await saveModelCall(sql, id, modelCall);
  for (let i = 0; i < 3; i++) await saveToolCall(sql, id, toolCall);
  const [first] = await listRuns(sql);
  assert.equal(first.id, id);
  assert.equal(first.cost, 0.005);
  assert.equal(first.modelCalls, 2);
  assert.equal(first.toolCalls, 3);
});

test("text that Postgres can't store is cleaned, not lost", async () => {
  const id = await startRun(sql, "odd text");
  const odd = "a\0b" + "😀".slice(0, 1); // a null character, and half an emoji from cutting a page short
  await saveToolCall(sql, id, { ...toolCall, result: odd });
  await saveModelCall(sql, id, { ...modelCall, input: [{ role: "tool", content: odd }] });
  const { steps } = (await loadRun(sql, id))!;
  const tool = steps.find((s) => s.type === "tool")!;
  assert.ok(tool.type === "tool");
  assert.equal(tool.result, "ab\uFFFD");
});

test("a missing run is undefined", async () => {
  assert.equal(await loadRun(sql, 999_999), undefined);
});

test("quotes come back in order, with the page they're from", async () => {
  const id = await startRun(sql, "quotes");
  await savePage(sql, id, { number: 1, url: "https://a.test", title: "A", text: "One. Two." });
  await savePage(sql, id, { number: 2, url: "https://b.test", text: "Three." });
  await saveQuote(sql, id, { number: 2, page: 2, from: 1, to: 1, text: "Three.", claim: "c2" });
  await saveQuote(sql, id, { number: 1, page: 1, from: 1, to: 2, text: "One. Two.", claim: "c1" });
  assert.deepEqual((await loadRun(sql, id))!.quotes, [
    { number: 1, page: 1, from: 1, to: 2, text: "One. Two.", claim: "c1", url: "https://a.test", title: "A", publishedAt: null },
    { number: 2, page: 2, from: 1, to: 1, text: "Three.", claim: "c2", url: "https://b.test", title: null, publishedAt: null },
  ]);
});

test("a quote can't be saved without its page, or borrow another run's", async () => {
  const other = await startRun(sql, "other");
  await savePage(sql, other, { number: 1, url: "https://a.test", text: "One." });
  const id = await startRun(sql, "no page");
  await assert.rejects(saveQuote(sql, id, { number: 1, page: 1, from: 1, to: 1, text: "One.", claim: "c" }), /page_id/);
});
