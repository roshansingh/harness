// Keeps a record of a run: every model call and tool call goes to the database and to Langfuse.
// The rest of the code only wraps its work in these functions. Outside a run they record nothing, so the
// files in steps/ still work without a database.
import { getActiveTraceId, startActiveObservation } from "@langfuse/tracing";
import { createLogger } from "./logger.ts";
import type { ModelCall, RunResults, ToolCallRecord } from "./store.ts";

const log = createLogger("record");

// Where records go. Tests pass in a fake one.
export type Recorder = {
  start: (request: string, traceId?: string) => Promise<number>; // returns the run's ID
  update: (runId: number, results: RunResults) => Promise<void>;
  modelCall: (runId: number, call: ModelCall) => Promise<void>;
  toolCall: (runId: number, call: ToolCallRecord) => Promise<void>;
  finish: (runId: number, error?: string) => Promise<void>;
};

// The program does one run at a time, one stage at a time, so this is all we need to remember.
let current: { recorder: Recorder; runId: number; stage: string } | undefined;

export async function recordRun<T>(request: string, recorder: Recorder, work: () => Promise<T>): Promise<T> {
  return startActiveObservation("research run", async (span) => {
    span.update({ input: request });
    const runId = await recorder.start(request, getActiveTraceId());
    span.otelSpan.updateName(`run ${runId}`); // the same number as in the viewer
    current = { recorder, runId, stage: "start" };

    const interrupted = Promise.withResolvers<never>();
    const onInterrupt = () => interrupted.reject(new Error("Stopped with Ctrl-C"));
    process.once("SIGINT", onInterrupt);
    try {
      const result = await Promise.race([work(), interrupted.promise]);
      await save(recorder.finish(runId));
      span.update({ output: result });
      return result;
    } catch (error) {
      await save(recorder.finish(runId, messageOf(error)));
      span.update({ level: "ERROR", statusMessage: messageOf(error) });
      throw error;
    } finally {
      process.off("SIGINT", onInterrupt);
      current = undefined;
    }
  }, { asType: "agent" });
}

// Groups everything that happens in one stage, such as "plan".
export async function stage<T>(name: string, work: () => Promise<T>): Promise<T> {
  if (current) current.stage = name;
  return startActiveObservation(name, async (span) => {
    const result = await work();
    span.update({ output: result });
    return result;
  }, { asType: "chain" });
}

export async function recordResults(results: RunResults): Promise<void> {
  if (current) await save(current.recorder.update(current.runId, results));
}

type ModelRequest = { model: string; messages: { role: string; content: string }[] };
type ModelResponse = {
  choices?: { message: unknown }[];
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    cost?: number;
    prompt_tokens_details?: { cached_tokens?: number };
  };
};

export async function recordModelCall<T extends ModelResponse>(request: ModelRequest, send: () => Promise<T>): Promise<T> {
  if (!current) return send();
  const { recorder, runId, stage } = current;
  // Copied now, because the agent adds to this list while it works.
  const call = { stage, model: request.model, input: [...request.messages], startedAt: new Date() };

  return startActiveObservation("model call", async (span) => {
    span.update({ model: call.model, input: call.input });
    try {
      const response = await send();
      const { usage } = response;
      const output = response.choices?.[0]?.message;
      const tokensIn = usage?.prompt_tokens;
      const tokensCached = usage?.prompt_tokens_details?.cached_tokens ?? 0;
      const tokensOut = usage?.completion_tokens;

      span.update({
        output,
        // Langfuse adds these up, so cached tokens are counted apart from the rest of the input.
        ...(usage && { usageDetails: { input: tokensIn! - tokensCached, input_cached_tokens: tokensCached, output: tokensOut! } }),
        ...(usage?.cost !== undefined && { costDetails: { total: usage.cost } }),
      });
      await save(recorder.modelCall(runId, { ...call, output, tokensIn, tokensCached, tokensOut, cost: usage?.cost, finishedAt: new Date() }));
      return response;
    } catch (error) {
      span.update({ level: "ERROR", statusMessage: messageOf(error) });
      await save(recorder.modelCall(runId, { ...call, error: messageOf(error), finishedAt: new Date() }));
      throw error;
    }
  }, { asType: "generation" });
}

// Tools report problems as text that starts with "Error:", so the model can read them.
export async function recordToolCall(name: string, args: string, run: () => Promise<string>): Promise<string> {
  if (!current) return run();
  const { recorder, runId, stage } = current;
  const startedAt = new Date();

  return startActiveObservation(name, async (span) => {
    const result = await run();
    const failed = result.startsWith("Error:");
    span.update({ input: args, output: result, ...(failed && { level: "WARNING" as const, statusMessage: result }) });
    await save(recorder.toolCall(runId, { stage, name, args, result, failed, startedAt, finishedAt: new Date() }));
    return result;
  }, { asType: "tool" });
}

// A missing record is a pity. Losing paid research because of it would be worse, so carry on.
async function save(saving: Promise<void>): Promise<void> {
  await saving.catch((error) => log.warn("couldn't save a record to the database", { error: messageOf(error) }));
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
