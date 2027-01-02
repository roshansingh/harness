// The whole harness: four stages, each passing its result to the next.
import { mkdir, writeFile } from "node:fs/promises";
import { research } from "./agent.ts";
import { clarify } from "./clarify.ts";
import { config } from "./config.ts";
import { openDb } from "./db.ts";
import { describeError } from "./errors.ts";
import { createLogger } from "./logger.ts";
import { makePlan } from "./plan.ts";
import { type Recorder, recordResults, recordRun, stage } from "./record.ts";
import { writeReport } from "./report.ts";
import { finishRun, saveModelCall, savePage, saveQuote, saveToolCall, startRun, updateRun } from "./store.ts";
import { askUser, print } from "./terminal.ts";
import { startTracing } from "./tracing.ts";

const log = createLogger("main");

// Connect first, so a problem shows up before you've typed anything or paid for anything.
const sql = await openDb(config.DATABASE_URL);
const tracing = await startTracing();

const recorder: Recorder = {
  async start(request, traceId) {
    const id = await startRun(sql, request, tracing.urlOf(traceId));
    log.info("run started", { watch: `http://localhost:${config.UI_PORT}/runs/${id}`, langfuse: tracing.urlOf(traceId) ?? "off" });
    return id;
  },
  update: (id, results) => updateRun(sql, id, results),
  modelCall: (id, call) => saveModelCall(sql, id, call),
  toolCall: (id, call) => saveToolCall(sql, id, call),
  page: (id, page) => savePage(sql, id, page),
  quote: (id, quote) => saveQuote(sql, id, quote),
  finish: (id, error) => finishRun(sql, id, error),
};

try {
  const request = await askUser("What do you want to research?\n> ");
  if (!request) throw new Error("Please type something to research");
  await recordRun(request, recorder, () => run(request));
} catch (error) {
  // Not a log line: you should see why it stopped whatever LOG_LEVEL is.
  process.stderr.write(`\n${describeError(error)}\n`);
  if (error instanceof Error) log.debug("where it happened", { stack: error.stack });
  process.exitCode = 1;
}
await tracing.stop();
await sql.end({ timeout: 5 });
process.exit(); // after Ctrl-C, a question or a tool may still be waiting

async function run(request: string): Promise<string> {
  const clarifications = await stage("clarify", () => clarify(request));
  await recordResults({ clarifications });
  const plan = await stage("plan", () => makePlan(request, clarifications));
  await recordResults({ plan });
  const result = await stage("research", () => research(plan));

  // Save the research first. It's the expensive part, so don't lose it if the report fails.
  await recordResults(result);
  const slug = request.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 50).replace(/^-|-$/g, "");
  const path = `${config.REPORTS_DIR}/${new Date().toISOString().slice(0, 10)}-${slug || "report"}`;
  await mkdir(config.REPORTS_DIR, { recursive: true });
  await writeFile(`${path}.json`, JSON.stringify({ plan, ...result }, null, 2));

  log.info("research saved, writing the report", { path: `${path}.json` });
  const report = await stage("report", () => writeReport(plan, result));
  await recordResults({ report });
  await writeFile(`${path}.md`, report);

  print(`\n${report}\nSaved to ${path}.md`);
  return report;
}
