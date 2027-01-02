# Deep research agent: design

**Why:** learn how an LLM harness works by building one from scratch, in small runnable steps.

## The whole system

```
  you: "best e-bike for commuting?"
   |
   v
+----------+  the model writes 3-5 questions, you answer them
| CLARIFY  |  src/clarify.ts
+----------+
   |  request + answers
   v
+----------+  the model writes a plan; you approve it or ask for changes
|   PLAN   |  src/plan.ts
+----------+
   |  goal + questions
   v
+----------+  the model searches and reads until it can answer      <-- the agent
| RESEARCH |  src/agent.ts, explained below
+----------+
   |  findings + list of pages opened
   v
+----------+  the model writes the report; our code checks the citations and adds the links
|  REPORT  |  src/report.ts
+----------+
   |
   v
  reports/<date>-<question>.md
```

Our code controls the order of the stages. Only the research stage is an agent, where the model
decides what to do next. Each stage starts a new conversation and sees only what is passed to it.

## The agent loop

A model can only do one thing: read messages and write the next one. It can't search, open pages, or
remember. The loop gives it those abilities. The model **asks**, and our code **acts**.

```
        messages = [ instructions, plan ]
                      |
                      v
  +---> 1. ASK THE MODEL                                    chat() in llm.ts
  |        Send all the messages, plus a description of each tool.
  |        On the last turn, tools are turned off, so it has to answer.
  |                   |
  |                   v
  |     2. DID IT ASK FOR TOOLS? ---- no ----> DONE: its reply is the findings
  |                   |
  |                  yes, for example:
  |                   |    search("bike lock test")
  |                   |    read_page("https://...")
  |                   v
  |     3. RUN THEM, all at the same time                   runTool() in tools.ts
  |        Each one gives back text, even when it fails:
  |          worked:  the search results or page text
  |          failed:  "Error: The page does not exist"
  |        Pages that opened and quotes that were saved are kept in notes.ts.
  |                   |
  |                   v
  |     4. ADD THE RESULTS TO THE MESSAGES
  |                   |
  +-------------------+  next turn, up to MAX_TURNS
```

### What the messages look like

This array is the agent's whole memory. It only ever grows, and all of it is sent on every turn:

```
turn 1 sends   system      "You are a careful web researcher..."
               user        "Goal: ...  Questions: 1. ... 2. ..."

turn 2 adds    assistant   tool_calls: [ A: search("lock test"), B: search("insurance") ]
               tool  (A)   "1. Stiftung Warentest..."
               tool  (B)   "1. Finanztip..."

turn 3 adds    assistant   tool_calls: [ C: read_page("https://...") ]
               tool  (C)   "Title: ...  the text of the page"

the end        assistant   "## 1. Which locks..."      <- no tool calls, so the loop stops
```

Each tool result carries the id of the call it answers (A, B, C), so the model can match them up.

### Who does what

| The model decides | Our code decides |
|---|---|
| What to search for, and which pages to open | Which tools exist, and what they can do |
| Whether a source is good enough | How much of each page it sees |
| What to do after an error | How many turns it gets |
| Which sentences to quote | The words of each quote, copied from the page |
| When it has enough to answer | That there's a turn for saving quotes before it writes up |

### Why it works this way

- **Errors go back as text.** A crash would end the run. A message lets the model try another page.
- **The turn limit is in code.** The instructions mention it too, but a prompt is only a request.
- **Messages are only added, never changed.** The provider can then reuse the part it has already
  processed (caching), which makes resending the history much cheaper.
- **Our code keeps the pages and quotes.** The report can only cite quotes our code copied from pages
  that were really opened, so the model can't make one up. It can still misread one: claims aren't checked.

## Steps

- [x] 1. `src/llm.ts`: one model call (messages, roles, tokens, no memory)
- [x] 2. `src/clarify.ts`: clarifying questions (reliable JSON from a model)
- [x] 3. `src/plan.ts`: a plan the user approves or revises (passing context)
- [x] 4. `src/tools.ts`: `search` and `read_page`, using Keenable (what a tool is)
- [x] 5. `src/agent.ts`: the loop (tool calls, limits, tool errors)
- [x] 6. `src/report.ts`: cited markdown report (grounding claims in sources)

Each step has a small demo in `steps/`.

## Decisions

- **Raw `fetch` to OpenRouter.** Considered the `openai` package (less code, hides the
  messages) and an agent framework (hides the loop). Raw `fetch` shows everything.
- **Model:** `deepseek/deepseek-v4.1-flash-1214`, which has open weights. Replaced Claude Sonnet 5.6
  on 2026-12-30: about 1-3 cents a run instead of about 31, with similar results in a small test.
  Set `MODEL` in `.env` to try another.
- **All settings live in `.env`,** checked at startup with Zod. No defaults in the code, so there is
  one place to look.
- **Node runs TypeScript directly;** `tsc` is only used for type checking.
- **Keenable for search and page reading.** Replaced Brave and our own HTML-to-text code on
  2026-12-30, because it also reads PDFs and JavaScript pages.
- **Every model and tool call is logged** to stderr by a small logger of our own. What the user is
  meant to read goes to stdout.

## Not now

Streaming, parallel agents, a database, a web UI.
