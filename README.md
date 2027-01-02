# Deep research agent

A small LLM harness built from scratch in TypeScript, to learn how agents work. You give it a
question. It asks a few clarifying questions, agrees a plan with you, researches the web, and
writes a report with sources.

It uses no agent framework and no model SDK. The few packages it needs check the settings (Zod), talk to Postgres, and send traces to Langfuse. Every message sent to the
model is visible in the code.

## Quick start

You need Node 24 or later (built and tested on Node 26), Docker for the database, and an [OpenRouter](https://openrouter.ai)
key for the model. Searching and reading pages uses [Keenable](https://docs.keenable.ai), which works
without a key up to an hourly limit. A free key removes that limit.

```
npm install
cp .env.sample .env     # then add your OPENROUTER_API_KEY
npm run db              # starts Postgres in Docker
npm start
```

Reports are saved in `reports/`. In three test runs with the default model, the research and report
took one to one and a half minutes and cost 1 to 3 cents. Bigger plans can cost more.

## See what happened

Every run is saved in Postgres as it happens: each message to and from the model, each tool call, and what it cost.

- **Viewer:** `npm run ui`, then open <http://localhost:4321>. Select any step to see exactly what was sent and
  what came back.
- **Langfuse** (optional): add your keys to `.env`, and each run also appears there. Its page in the viewer links to
  it. This sends everything in the run to Langfuse.
- **SQL:** `docker compose exec postgres psql -U harness`. The tables are in [db/](db/).

Ctrl-C stops a run. Its steps are kept, including the one it cut short, whose cost shows as "unknown" because we
never got the bill.

`docker compose down` stops the database and keeps your runs. Adding `-v` deletes them.

```
chat() and runTool()
     |
  record.ts   wraps each call, and notes what went in, what came out, and when
     |
     +--> store.ts --> Postgres --> ui.ts, views.ts   the viewer
     +--> Langfuse                                    set up in tracing.ts
```

## How it works

```
your question
     |
  clarify    the model writes 3-5 questions, you answer them
     |
  plan       the model writes a plan, you approve it or ask for changes
     |
  research   the model searches and reads pages until it has answers   <- the agent
     |
  report     the model writes it up, our code checks and adds the links
     |
reports/<date>-<question>.md
```

Our code decides the order of the stages. Only the research stage is an agent: there, the model
decides what to do next.

## The code

| File | What it does |
|---|---|
| `src/main.ts` | Runs the four stages in order. **Start here.** |
| `src/clarify.ts` | Stage 1: clarifying questions |
| `src/plan.ts` | Stage 2: the plan, and revising it |
| `src/agent.ts` | Stage 3: the agent loop |
| `src/report.ts` | Stage 4: the report and its citations |
| `src/llm.ts` | The only file that talks to the model |
| `src/tools.ts` | The `search`, `read_page` and `save_quote` tools |
| `src/notes.ts` | The pages and quotes collected in a run |
| `src/sentences.ts` | Numbers the sentences on a page |
| `src/checked.ts` | Checks a reply, and lets the model fix it once |
| `src/terminal.ts` | Shows you things, and reads what you type |
| `src/config.ts` | Loads the settings from `.env` and checks them |
| `src/logger.ts` | Logs what the program is doing |
| `src/record.ts` | Records every model call and tool call |
| `src/db.ts` | Connects to Postgres, and runs new files in `db/` |
| `src/store.ts` | Every database query |
| `src/tracing.ts` | Sets up Langfuse |
| `src/ui.ts`, `src/server.ts`, `src/views.ts` | The viewer: starting it, its web server, and its pages |
| `src/errors.ts` | Says what went wrong, in one line |

## Learn it step by step

Each step has a small demo that you can run by itself.

| Run | Idea | Uses |
|---|---|---|
| `npm run step1` | The model has no memory | model |
| `npm run step2` | Getting data, not prose, from a model | model |
| `npm run step3` | Passing context between stages | model |
| `npm run step4` | Tools are ordinary functions | search only |
| `npm run step5` | The agent loop | model and search (the expensive one) |
| `npm run step6` | Citations you can check | model; run step 5 first |

### 1. The model has no memory

Every call starts from nothing. A chat is an array of messages that our code keeps and resends each
time. Much of a harness's job is deciding what goes in that array.

### 2. A prompt is a request, not a guarantee

To use a reply in code, we need a known shape. A JSON schema sent with the request sets the shape,
and our own code checks the rules, such as "3 to 5 questions". If a check fails, we send the model
its reply and the reason, and it tries once more.

### 3. Stages share only what you pass them

The planner doesn't see the clarifying conversation. We write your question and answers into a new
message. We also include today's date, which the model can't know otherwise.

### 4. A tool is a function plus a description

The model sees only the name, description, and parameters, so a tool description is really a prompt.
Tool errors are returned as text instead of thrown, so the model can read them and try something else.

### 5. An agent is a loop

This is the core of `src/agent.ts`, slightly simplified:

```ts
for (let turn = 1; turn <= MAX_TURNS; turn++) {
  const reply = await chat(messages, { tools: TOOLS }); // the model decides
  messages.push(reply);
  if (!reply.tool_calls) return reply.content; // no tools wanted, so it's finished
  const results = await Promise.all(reply.tool_calls.map(runToolCall)); // our code acts
  messages.push(...results); // the model sees the results next time round
}
```

The model never runs anything itself. It asks, and our code does the work. On the last turn, the
code turns tools off so the model has to write up what it has.

The whole history is resent every turn, so it's the main cost. Prompt caching makes the repeated
part much cheaper.

The real one also makes sure there's time to open pages and save quotes: near the end, it offers only the
tool for that. It refuses any tool it didn't offer.

### 6. Take away the chance to make things up

The agent never types a quote. It says which sentences it wants, and our code copies them from the page.

The report writer never writes a link. It gets the numbered quotes and cites them like `[3]`. Our code
rejects numbers that don't exist, turns the rest into links, and lists the exact words at the end. With
no quotes at all, our code doesn't ask for a report.

## Reading the log

```
23:01:12 INFO  [agent] turn 4 of 12
23:01:15 INFO  [llm] model replied messages=21 tokens_in=72886 cached=55848 tokens_out=683 cost=$0.0550 finish=tool_calls
23:01:16 WARN  [agent] read_page failed args="{\"url\": \"...\"}" result="Error: The page does not exist"
```

`finish` says why the model stopped: `stop` means it finished, `tool_calls` means it wants tools
run, and `length` means its reply was cut off. A `[check]` line means a reply broke a rule.

Logs say what the program is doing. They go to stderr, while the questions, plan, and report go to
stdout, so you can save them separately: `npm run step6 2> log.txt`. Set `LOG_LEVEL=warn` to see
only problems, or `silent` for none.

## Settings

All settings are in `.env`, and [.env.sample](.env.sample) explains each one. `src/config.ts` checks
them at startup and lists anything missing or wrong. There are no defaults in the code, so a new
setting has to be added to `.env`, `.env.sample`, and `src/config.ts`.

These matter most:

| Setting | What it does |
|---|---|
| `MODEL` | Which OpenRouter model to use |
| `MAX_TURNS` | How long the agent can research |
| `PAGE_MAX_CHARS` | How much of each page the model sees |
| `LOG_LEVEL` | How much to log |

Lower `MAX_TURNS` or `PAGE_MAX_CHARS` for cheaper but shallower research. To change a setting for one
run, put it in front of the command: `MAX_TURNS=5 npm start`.

After a change, run `npm run check` for the types, `npm test` for the tests, and `npm run test:db` for the tests that
need the database. They make no paid calls and don't touch your saved runs.

## Limits

- **Claims aren't checked.** A quote is always the page's exact words, but nothing checks that it supports
  the sentence citing it. The writer can also add its own reasoning. Check anything important yourself.
- **Some pages can't be read,** such as ones that need a login or payment. Long pages are cut off.
- **A stopped run can't carry on yet.** What it did is saved, but a new run starts from the beginning.
- **Searches aren't private.** Keenable logs searches, page addresses, and results, with no fixed
  deletion date. Don't research anything confidential.
- **It's a learning project, not a product.** Keenable's terms are also unclear about commercial use,
  so get their permission before building a product on it.
- **Web pages can try to mislead the model.** The prompt tells it to ignore instructions in pages,
  but that's a request, not a guarantee.

## What comes next

[docs/plan.md](docs/plan.md) lists the slices we're adding, one at a time.

[docs/research](docs/research/README.md) describes what a production version would look like, where
the hard parts are, and what to build first.

The original design and its decisions are in [docs/design.md](docs/design.md).
