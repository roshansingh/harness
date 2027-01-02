// Every question we ask the database, in one place.
import type { Clarification } from "./clarify.ts";
import type { Db } from "./db.ts";
import type { Page, Quote } from "./notes.ts";
import type { Plan } from "./plan.ts";

type Timing = { startedAt: Date; finishedAt: Date };

export type ModelCall = Timing & {
  stage: string;
  model: string;
  input: { role: string; content: string; [key: string]: unknown }[];
  output?: unknown;
  error?: string;
  tokensIn?: number;
  tokensCached?: number;
  tokensOut?: number;
  cost?: number;
};
export type ToolCallRecord = Timing & { stage: string; name: string; args: string; result: string; failed: boolean };

// What a run has produced so far.
export type RunResults = {
  clarifications?: Clarification[];
  plan?: Plan;
  findings?: string;
  sources?: string[];
  report?: string;
};

// --- Saving ---

export async function startRun(sql: Db, request: string, traceUrl?: string): Promise<number> {
  const [row] = await sql`
    insert into runs (request, trace_url) values (${clean(request)}, ${traceUrl ?? null})
    returning id::int`;
  return row.id;
}

// Changes only what it's given.
export async function updateRun(sql: Db, id: number, results: RunResults): Promise<void> {
  await sql`
    update runs set
      clarifications = coalesce(${json(sql, results.clarifications)}, clarifications),
      plan           = coalesce(${json(sql, results.plan)}, plan),
      findings       = coalesce(${text(results.findings)}, findings),
      sources        = coalesce(${json(sql, results.sources)}, sources),
      report         = coalesce(${text(results.report)}, report)
    where id = ${id}`;
}

export async function finishRun(sql: Db, id: number, error?: string): Promise<void> {
  await sql`
    update runs set status = ${error === undefined ? "done" : "failed"}, error = ${text(error)}, finished_at = now()
    where id = ${id}`;
}

export async function saveModelCall(sql: Db, runId: number, call: ModelCall): Promise<void> {
  await sql`
    insert into model_calls
      (run_id, stage, model, input, output, error, tokens_in, tokens_cached, tokens_out, cost, started_at, finished_at)
    values
      (${runId}, ${call.stage}, ${call.model}, ${json(sql, call.input)}, ${json(sql, call.output)}, ${text(call.error)},
       ${call.tokensIn ?? null}, ${call.tokensCached ?? null}, ${call.tokensOut ?? null}, ${call.cost ?? null},
       ${call.startedAt}, ${call.finishedAt})`;
}

export async function saveToolCall(sql: Db, runId: number, call: ToolCallRecord): Promise<void> {
  await sql`
    insert into tool_calls (run_id, stage, name, args, result, failed, started_at, finished_at)
    values (${runId}, ${call.stage}, ${clean(call.name)}, ${clean(call.args)}, ${clean(call.result)}, ${call.failed},
            ${call.startedAt}, ${call.finishedAt})`;
}

export async function savePage(sql: Db, runId: number, page: Page): Promise<void> {
  await sql`
    insert into pages (run_id, number, url, title, published_at, text)
    values (${runId}, ${page.number}, ${clean(page.url)}, ${text(page.title)}, ${text(page.publishedAt)}, ${clean(page.text)})`;
}

export async function saveQuote(sql: Db, runId: number, quote: Quote): Promise<void> {
  await sql`
    insert into quotes (run_id, number, page_id, first_sentence, last_sentence, text, claim)
    values (${runId}, ${quote.number}, (select id from pages where run_id = ${runId} and number = ${quote.page}),
            ${quote.from}, ${quote.to}, ${clean(quote.text)}, ${clean(quote.claim)})`;
}

// Postgres refuses null characters and broken emoji, and web pages contain both.
const clean = (value: string) => value.replaceAll("\0", "").toWellFormed();
const text = (value: string | undefined) => (value === undefined ? null : clean(value));
const json = (sql: Db, value: unknown) =>
  value === undefined
    ? null
    : sql.json(JSON.parse(JSON.stringify(value), (_key, v) => (typeof v === "string" ? clean(v) : v)));

// --- Reading ---

export type RunSummary = {
  id: number; request: string; status: "running" | "done" | "failed";
  startedAt: Date; finishedAt: Date | null; cost: number; modelCalls: number; toolCalls: number;
};

export async function listRuns(sql: Db): Promise<RunSummary[]> {
  return sql<RunSummary[]>`
    select id::int, request, status, started_at as "startedAt", finished_at as "finishedAt",
      (select coalesce(sum(cost), 0)::float8 from model_calls where run_id = runs.id) as cost,
      (select count(*)::int from model_calls where run_id = runs.id) as "modelCalls",
      (select count(*)::int from tool_calls where run_id = runs.id) as "toolCalls"
    from runs order by runs.id desc limit 200`;
}

// Postgres gives null for an empty column, where our own code uses undefined.
type Nullable<T> = { [K in keyof T]-?: undefined extends T[K] ? Exclude<T[K], undefined> | null : T[K] };
export type ModelStep = { type: "model" } & Nullable<ModelCall>;
export type ToolStep = { type: "tool" } & ToolCallRecord;
export type Step = ModelStep | ToolStep;
export type QuoteWithPage = Quote & { url: string; title: string | null };
export type Run = Nullable<RunResults> & {
  id: number; request: string; status: RunSummary["status"]; error: string | null; traceUrl: string | null;
  startedAt: Date; finishedAt: Date | null; steps: Step[]; quotes: QuoteWithPage[];
};

export async function loadRun(sql: Db, id: number): Promise<Run | undefined> {
  const [run] = await sql<Omit<Run, "steps" | "quotes">[]>`
    select id::int, request, status, error, clarifications, plan, findings, sources, report, trace_url as "traceUrl",
      started_at as "startedAt", finished_at as "finishedAt"
    from runs where id = ${id}`;
  if (!run) return undefined;

  const [models, tools, quotes] = await Promise.all([
    sql<Omit<ModelStep, "type">[]>`
      select stage, model, input, output, error, tokens_in as "tokensIn", tokens_cached as "tokensCached",
        tokens_out as "tokensOut", cost::float8, started_at as "startedAt", finished_at as "finishedAt"
      from model_calls where run_id = ${id} order by id`,
    sql<Omit<ToolStep, "type">[]>`
      select stage, name, args, result, failed, started_at as "startedAt", finished_at as "finishedAt"
      from tool_calls where run_id = ${id} order by id`,
    sql<QuoteWithPage[]>`
      select quotes.number, pages.number as page, first_sentence as "from", last_sentence as "to", quotes.text, claim, url, title
      from quotes join pages on pages.id = page_id where quotes.run_id = ${id} order by quotes.number`,
  ]);
  const steps: Step[] = [
    ...models.map((m) => ({ type: "model" as const, ...m })),
    ...tools.map((t) => ({ type: "tool" as const, ...t })),
  ];
  return { ...run, quotes: [...quotes], steps: steps.sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime()) };
}
