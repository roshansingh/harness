# Deep research agent: design

**Why:** learn how an LLM harness works by building one from scratch, in small runnable steps.

    prompt -> clarify (3-5 questions) -> plan (user approves) -> research loop -> report.md

Our code controls the order of the stages. Only the research stage is an agent,
where the model decides what to do next.

## Steps

- [x] 1. `src/llm.ts`: one model call (messages, roles, tokens, no memory)
- [x] 2. `src/clarify.ts`: clarifying questions (reliable JSON from a model)
- [x] 3. `src/plan.ts`: a plan the user approves or revises (passing context)
- [x] 4. `src/tools.ts`: `search` (Brave) and `read_page` (what a tool is)
- [x] 5. `src/agent.ts`: the loop (tool calls, limits, tool errors)
- [x] 6. `src/report.ts`: cited markdown report (grounding claims in sources)

Each step has a small demo in `steps/`. We pause after each one.

## Decisions

- **Raw `fetch` to OpenRouter.** Considered the `openai` package (less code, hides the
  messages) and an agent framework (hides the loop). Raw `fetch` shows everything.
- **Model:** `anthropic/claude-sonnet-5.6`, set in one place in `src/llm.ts`.
- **Node runs TypeScript directly;** `tsc` is only used for type checking.
- **Every model and tool call is logged** with its token count.

## Not now

Streaming, parallel agents, a database, a web UI.
