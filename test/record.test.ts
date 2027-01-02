import assert from "node:assert/strict";
import { test } from "node:test";
import { InMemorySpanExporter, NodeTracerProvider, SimpleSpanProcessor } from "@opentelemetry/sdk-trace-node";
import { type Recorder, recordModelCall, recordRun, recordToolCall, stage } from "../src/record.ts";

// Stands in for the database, and remembers what it was asked to save.
function fakeRecorder(broken = false) {
  const saved: Record<string, any>[] = [];
  const save = (kind: string) => async (_id: number, data: object) => {
    if (broken) throw new Error("database is down");
    saved.push({ kind, ...data });
  };
  const recorder: Recorder = {
    start: async (request) => (saved.push({ kind: "start", request }), 7),
    update: save("update"),
    modelCall: save("model"),
    toolCall: save("tool"),
    finish: async (id, error) => void saved.push({ kind: "finish", id, error }),
  };
  return { recorder, saved };
}
const request = { model: "m1", messages: [{ role: "user", content: "hi" }] };
const response = {
  choices: [{ message: { content: "yo" }, finish_reason: "stop" }],
  usage: { prompt_tokens: 10, completion_tokens: 5, cost: 0.01, prompt_tokens_details: { cached_tokens: 4 } },
};

test("a model call is saved with its stage, tokens and cost", async () => {
  const { recorder, saved } = fakeRecorder();
  await recordRun("r", recorder, () => stage("plan", async () => {
    assert.equal(await recordModelCall(request, async () => response), response);
  }));
  const call = saved.find((s) => s.kind === "model")!;
  assert.equal(call.stage, "plan");
  assert.deepEqual(call.input, request.messages);
  assert.deepEqual(call.output, { content: "yo" });
  assert.deepEqual([call.tokensIn, call.tokensCached, call.tokensOut, call.cost], [10, 4, 5, 0.01]);
  assert.deepEqual(saved.at(-1), { kind: "finish", id: 7, error: undefined });
});

test("a failed model call is saved, and the error still reaches the caller", async () => {
  const { recorder, saved } = fakeRecorder();
  const run = recordRun("r", recorder, () => stage("plan", () => recordModelCall(request, async () => { throw new Error("503 busy"); })));
  await assert.rejects(run, /503 busy/);
  assert.equal(saved.find((s) => s.kind === "model")!.error, "503 busy");
  assert.equal(saved.at(-1)!.error, "503 busy"); // the run is marked as failed too
});

test("a tool call is saved, and an error result counts as failed", async () => {
  const { recorder, saved } = fakeRecorder();
  await recordRun("r", recorder, () => stage("research", async () => {
    await recordToolCall("search", '{"query":"x"}', async () => "1. A page");
    await recordToolCall("read_page", "{oops", async () => "Error: bad JSON");
  }));
  const tools = saved.filter((s) => s.kind === "tool");
  assert.deepEqual(tools.map((t) => t.failed), [false, true]);
  assert.equal(tools[1].args, "{oops");
});

test("if saving fails, the research carries on", async () => {
  const { recorder } = fakeRecorder(true);
  const result = await recordRun("r", recorder, () => stage("plan", () => recordModelCall(request, async () => response)));
  assert.equal(result, response);
});

test("outside a run, calls just work", async () => {
  assert.equal(await recordModelCall(request, async () => response), response);
  assert.equal(await recordToolCall("search", "{}", async () => "ok"), "ok");
});

test("Ctrl-C marks the run as failed", async () => {
  const { recorder, saved } = fakeRecorder();
  const run = recordRun("r", recorder, () => new Promise(() => void setTimeout(() => process.emit("SIGINT"), 10)));
  await assert.rejects(run, /Stopped/);
  assert.match(saved.at(-1)!.error, /Stopped/);
});

test("the trace is named after the run's ID, so it's easy to match with the viewer", async () => {
  const exporter = new InMemorySpanExporter(); // catches what would go to Langfuse
  const provider = new NodeTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] });
  provider.register();
  const { recorder } = fakeRecorder();
  await recordRun("r", recorder, () => stage("plan", async () => "ok"));
  assert.deepEqual(exporter.getFinishedSpans().map((s) => s.name), ["plan", "run 7"]);
  await provider.shutdown();
});
