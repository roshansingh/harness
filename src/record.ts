// Keeps a record of a run: every model call and tool call goes to the database and to Langfuse.
// The rest of the code only wraps its work in these functions. Outside a run they record nothing, so the
// files in steps/ still work without a database.
import { getActiveTraceId, startActiveObservation } from "@langfuse/tracing";
import { describeError } from "./errors.ts";
import { createLogger } from "./logger.ts";
import type { Page, Quote } from "./notes.ts";
import type { ModelCall, RunResults, ToolCallRecord } from "./store.ts";

const log = createLogger("record");

const SAVE_TIMEOUT_MS = 5000;

// Where records go. Tests pass in a fake one.
export type Recorder = {
  start: (request: string, traceId?: string) => Promise<number>; // returns the run's ID
  update: (runId: number, results: RunResults) => Promise<void>;
  modelCall: (runId: number, call: ModelCall) => Promise<void>;
  toolCall: (runId: number, call: ToolCallRecord) => Promise<void>;
  page: (runId: number, page: Page) => Promise<void>;
  quote: (runId: number, quote: Quote) => Promise<void>;
  finish: (runId: number, error?: string) => Promise<void>;
};

// The program does one run at a time, one stage at a time, so this is all we need to remember.
let current: CurrentRun | undefined;
type CurrentRun = {
  recorder: Recorder;
  runId: number;
  stage: string;
  signal: AbortSignal; // aborted when you press Ctrl-C
  stopped: Promise<never>; // fails at that moment
  open: Set<Promise<unknown>>; // steps that haven't been recorded yet
};

export async function recordRun<T>(request: string, recorder: Recorder, work: () => Promise<T>): Promise<T> {
  return startActiveObservation("research run", async (span) => {
    span.update({ input: request });
    const runId = await recorder.start(request, getActiveTraceId());
    span.otelSpan.updateName(`run ${runId}`); // the same number as in the viewer

    const stop = new AbortController();
    const stopped = Promise.withResolvers<never>();
    stopped.promise.catch(() => {}); // it's fine if nothing is waiting for it
    const onInterrupt = () => {
      const reason = new Error("Stopped with Ctrl-C");
      stop.abort(reason);
      stopped.reject(reason);
    };
    process.once("SIGINT", onInterrupt);

    const open = new Set<Promise<unknown>>();
    current = { recorder, runId, stage: "start", signal: stop.signal, stopped: stopped.promise, open };
    try {
      const result = await Promise.race([work(), stopped.promise]);
      await save(recorder.finish(runId));
      span.update({ output: result });
      return result;
    } catch (error) {
      await Promise.allSettled(open); // let the steps that were cut short be recorded first
      await save(recorder.finish(runId, describeError(error)));
      span.update({ level: "ERROR", statusMessage: describeError(error) });
      throw error;
    } finally {
      process.off("SIGINT", onInterrupt);
      current = undefined;
    }
  }, { asType: "agent" });
}

// Groups everything that happens in one stage, such as "plan".
export async function stage<T>(name: string, work: () => Promise<T>): Promise<T> {
  if (!current) return work();
  const run = current;
  run.stage = name;
  return track(run, startActiveObservation(name, async (span) => {
    try {
      const result = await untilStopped(run, work);
      span.update({ output: result });
      return result;
    } catch (error) {
      span.update({ level: "ERROR", statusMessage: describeError(error) });
      throw error;
    }
  }, { asType: "chain" }));
}

// Waits for the work, but gives up on it at once if you press Ctrl-C.
function untilStopped<T>(run: CurrentRun, work: () => Promise<T>): Promise<T> {
  run.signal.throwIfAborted(); // don't start anything new after Ctrl-C
  return Promise.race([work(), run.stopped]);
}

function track<T>(run: CurrentRun, step: Promise<T>): Promise<T> {
  run.open.add(step);
  const done = () => void run.open.delete(step);
  step.then(done, done);
  return step;
}

export async function recordResults(results: RunResults): Promise<void> {
  if (current) await save(current.recorder.update(current.runId, results));
}

export async function recordPage(page: Page): Promise<void> {
  if (current) await save(current.recorder.page(current.runId, page));
}

export async function recordQuote(quote: Quote): Promise<void> {
  if (current) await save(current.recorder.quote(current.runId, quote));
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

export async function recordModelCall<T extends ModelResponse>(request: ModelRequest, send: (signal?: AbortSignal) => Promise<T>): Promise<T> {
  if (!current) return send();
  const run = current;
  const { recorder, runId, stage } = run;
  // Copied now, because the agent adds to this list while it works.
  const call = { stage, model: request.model, input: [...request.messages], startedAt: new Date() };

  return track(run, startActiveObservation("model call", async (span) => {
    span.update({ model: call.model, input: call.input });
    try {
      const response = await untilStopped(run, () => send(run.signal));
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
      span.update({ level: "ERROR", statusMessage: describeError(error) });
      await save(recorder.modelCall(runId, { ...call, error: describeError(error), finishedAt: new Date() }));
      throw error;
    }
  }, { asType: "generation" }));
}

// Tools report problems as text that starts with "Error:", so the model can read them.
export async function recordToolCall(name: string, args: string, work: () => Promise<string>): Promise<string> {
  if (!current) return work();
  const run = current;
  const { recorder, runId, stage } = run;
  const startedAt = new Date();

  return track(run, startActiveObservation(name, async (span) => {
    const note = async (result: string) => {
      const failed = result.startsWith("Error:");
      span.update({ input: args, output: result, ...(failed && { level: "WARNING" as const, statusMessage: result }) });
      await save(recorder.toolCall(runId, { stage, name, args, result, failed, startedAt, finishedAt: new Date() }));
    };
    try {
      const result = await untilStopped(run, work);
      await note(result);
      return result;
    } catch (error) {
      await note(`Error: ${describeError(error)}`);
      throw error;
    }
  }, { asType: "tool" }));
}

// A missing record is a pity. Losing paid research because of it would be worse, so carry on.
async function save(saving: Promise<void>): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const tooSlow = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer after ${SAVE_TIMEOUT_MS / 1000} seconds`)), SAVE_TIMEOUT_MS);
  });
  try {
    await Promise.race([saving, tooSlow]);
  } catch (error) {
    log.warn("couldn't save a record to the database", { error: describeError(error) });
  } finally {
    clearTimeout(timer);
  }
}
