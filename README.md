# Deep research agent

A small LLM harness built from scratch in TypeScript, to learn how agents work. You give it a
question. It asks a few clarifying questions, agrees a plan with you, researches the web, and
writes a report with sources.

It uses no agent framework and no SDK, and has no runtime dependencies. Every message sent to the
model is visible in the code.

## Quick start

You need Node 24 or later (built and tested on Node 26) and an [OpenRouter](https://openrouter.ai)
key for the model. Searching and reading pages uses [Keenable](https://docs.keenable.ai), which works
without a key up to an hourly limit. A free key removes that limit.

Create a `.env` file:

```
OPENROUTER_API_KEY=your-key
KEENABLE_API_KEY=your-key   # optional
MODEL=qwen/qwen4-35b-a3b    # optional, to try another model
```

Then:

```
npm install
npm start
```

Reports are saved in `reports/`. In three test runs with the default model, the research and report
took one to one and a half minutes and cost 1 to 3 cents. Bigger plans can cost more.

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
| `src/tools.ts` | The `search` and `read_page` tools |
| `src/checked.ts` | Checks a reply, and lets the model fix it once |
| `src/terminal.ts` | Reads what you type |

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

### 6. Take away the chance to make things up

The report writer never writes a link. It gets a numbered list of pages the agent opened and cites
them like `[3]`. Our code rejects numbers that don't exist and turns the rest into links.

## Reading the log

```
[turn 4/12]
  [llm] sent 21 message(s) | 72886 tokens in (55848 cached), 683 out | $0.0550 | finish: tool_calls
  [tool] read_page {"url": "..."} -> Error: The page returned 403
```

`finish` says why the model stopped: `stop` means it finished, `tool_calls` means it wants tools
run, and `length` means its reply was cut off. A `[check]` line means a reply broke a rule.

## Settings

| Setting | Where | Now |
|---|---|---|
| Model | `MODEL` in `.env`, or the default in `src/llm.ts` | `deepseek/deepseek-v4.1-flash-1214` |
| Longest reply | `max_tokens` in `src/llm.ts` | 16,000 tokens |
| Research turns | `MAX_TURNS` in `src/agent.ts` | 12 |
| Text kept per page | `MAX_PAGE_CHARS` in `src/tools.ts` | 20,000 characters |

Lower `MAX_TURNS` or `MAX_PAGE_CHARS` for cheaper but shallower research.
Run `npm run check` to check the types after a change.

## Limits

- **Claims aren't checked.** A link proves the agent opened the page, not that the page supports the
  claim. The writer can also add its own reasoning. Check anything important yourself.
- **Some pages can't be read,** such as ones that need a login or payment. Long pages are cut off.
- **Searches aren't private.** Keenable logs searches, page addresses, and results, with no fixed
  deletion date. Don't research anything confidential.
- **It's a learning project, not a product.** Keenable's terms are also unclear about commercial use,
  so get their permission before building a product on it.
- **Web pages can try to mislead the model.** The prompt tells it to ignore instructions in pages,
  but that's a request, not a guarantee.

## Ideas for later

[docs/research](docs/research/README.md) describes what a production version would look like, where
the hard parts are, and what to build first.

The original design and its decisions are in [docs/design.md](docs/design.md).
