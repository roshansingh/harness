import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { InMemorySpanExporter, NodeTracerProvider, SimpleSpanProcessor } from "@opentelemetry/sdk-trace-node";
import { type Recorder, recordModelCall, recordPage, recordQuote, recordRun, recordToolCall, stage } from "../src/record.ts";

// Catches what would go to Langfuse.
const exporter = new InMemorySpanExporter();
new NodeTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] }).register();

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
    page: save("page"),
    quote: save("quote"),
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
  exporter.reset();
  const { recorder } = fakeRecorder();
  await recordRun("r", recorder, () => stage("plan", async () => "ok"));
  assert.deepEqual(exporter.getFinishedSpans().map((s) => s.name), ["plan", "run 7"]);
});

// Presses Ctrl-C once the work has started.
const pressCtrlC = () => void setTimeout(() => process.emit("SIGINT"), 10);
const never = () => new Promise<never>(() => {});

test("Ctrl-C during a model call records the call, cancels it, and ends its spans", async () => {
  exporter.reset();
  const { recorder, saved } = fakeRecorder();
  let signal: AbortSignal | undefined;
  const run = recordRun("r", recorder, () => stage("research", () => {
    pressCtrlC();
    return recordModelCall(request, (s) => ((signal = s), never()));
  }));
  await assert.rejects(run, /Stopped/);
  assert.equal(signal?.aborted, true);
  assert.deepEqual(saved.slice(1).map((s) => s.kind), ["model", "finish"]); // saved before the run is closed
  assert.match(saved[1].error, /Stopped/);
  assert.deepEqual(exporter.getFinishedSpans().map((s) => s.name).sort(), ["model call", "research", "run 7"]);
});

test("Ctrl-C during tool calls records them all, and nothing new starts", async () => {
  const { recorder, saved } = fakeRecorder();
  let started = false;
  const run = recordRun("r", recorder, () => stage("research", async () => {
    pressCtrlC();
    await Promise.allSettled([recordToolCall("search", "{}", never), recordToolCall("read_page", "{}", never)]);
    await recordModelCall(request, async () => ((started = true), response));
  }));
  await assert.rejects(run, /Stopped/);
  assert.deepEqual(saved.filter((s) => s.kind === "tool").map((t) => [t.name, t.failed]), [["search", true], ["read_page", true]]);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(started, false);
});

test("a database that never answers doesn't hold up the research", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const { recorder } = fakeRecorder();
    const run = recordRun("r", { ...recorder, modelCall: never, finish: never }, () => stage("plan", () => recordModelCall(request, async () => response)));
    let result: unknown;
    void run.then((r) => (result = r));
    for (let i = 0; i < 4; i++) {
      await new Promise((resolve) => setImmediate(resolve));
      mock.timers.tick(5000);
    }
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(result, response);
  } finally {
    mock.timers.reset();
  }
});

test("pages and quotes are saved during a run, and ignored outside one", async () => {
  const page = { number: 1, url: "https://a.test", text: "One." };
  const quote = { number: 1, page: 1, from: 1, to: 1, text: "One.", claim: "c" };
  const { recorder, saved } = fakeRecorder();
  await recordPage(page);
  await recordRun("r", recorder, async () => {
    await recordPage(page);
    await recordQuote(quote);
  });
  assert.deepEqual(saved.slice(1, -1), [{ kind: "page", ...page }, { kind: "quote", ...quote }]);
});
