# Long-running job infrastructure

> Written by a research subagent on 2026-12-30. The sources have not been rechecked.
> "Your baseline" means the harness in this repo on that date. [Back to the design](../README.md)

**Recommendation:** use DBOS on managed Postgres with always-on workers. The report is based on official pages plus five published accounts.

Dates in brackets are page dates. "n.d." means no date was visible in what I retrieved. I opened everything on 2026-12-30, mostly through a summarising fetch tool, so recheck prices before buying.

## Durable execution options (vendor-stated)

| Option | Limits | Price |
|---|---|---|
| **DBOS** (Postgres library) | [Keep large outputs in object storage](https://docs.dbos.dev/architecture) (n.d.); no hard size limit found | [Library free; Pro $99/mo, 1M checkpoints](https://www.dbos.dev/dbos-pricing) (n.d.) |
| **Inngest** | [1,000 steps/run, 4 MiB/step, 32 MiB/run, 2h/step](https://www.inngest.com/docs/usage-limits/inngest) (n.d.) | [Pro from $99/mo, 1M executions](https://www.inngest.com/pricing) (n.d.) |
| **Trigger.dev** | [No duration cap; 3 MB payload, 10 MB output](https://trigger.dev/docs/limits) (2026-12-21) | [Pro $50/mo plus compute; waits over 5s free](https://trigger.dev/pricing) (n.d.) |
| **Temporal Cloud** | [51,200 events or 50 MB history; 2 MB payload](https://docs.temporal.io/cloud/limits) (2026-12-09) | [No base fee; $50/M actions; Business $500/mo minimum](https://temporal.io/pricing) (n.d.) |
| **Cloudflare Workflows** | [10,000 steps by default; 1 MiB result; 1 GB state](https://developers.cloudflare.com/workflows/reference/limits/) (2026-12-21) | [500k steps included, then $0.80/100k](https://developers.cloudflare.com/workflows/reference/pricing/) (2026-12-08) |
| **Vercel Workflows** | [25,000 events on Node; 50 MB payload](https://vercel.com/docs/workflows/pricing) (2026-12-15) | $0.02/1k events, plus storage and compute (same page) |
| **AWS Lambda durable functions** | [Runs up to one year; TypeScript SDK](https://docs.aws.amazon.com/lambda/latest/dg/durable-functions.html) (n.d.) | Not checked |
| **Restate** | Size limits not found | [100k actions free; paid rates not shown](https://restate.dev/pricing) (n.d.) |

**Trade-offs**
- **Trigger.dev:** a retry [reruns `run()` from the top](https://trigger.dev/docs/idempotency) (n.d.). Paid calls therefore need child tasks with idempotency keys, or your own cache. Runs do [stay on their starting version](https://trigger.dev/docs/versioning) across deploys (n.d.).
- **DBOS deploys:** recovery [only resumes workflows on a matching application version](https://docs.dbos.dev/typescript/tutorials/upgrading-workflows) (n.d.). Either drain old workers or pin the version and patch.
- **DBOS recovery:** Conductor automates it. Without Conductor, [a permanently lost worker's runs need explicit recovery](https://docs.dbos.dev/production/workflow-recovery) (n.d.).
- **Inference:** a hand-built Postgres queue solves dispatch. You would still have to write replay, waits, versioning and recovery.

**Cost inference:** a 200-step run uses about 201 DBOS checkpoints or Inngest executions, so 1M covers roughly 5,000 runs. Model spend should dominate: Google estimates [$1–3 per Deep Research task](https://aistudio.google.com/docs/deep-research) (n.d.).

## Checkpoints and paid calls

**Facts**
- DBOS [never re-executes a completed step](https://docs.dbos.dev/typescript/tutorials/workflow-tutorial), but an interrupted step can run again (n.d.). An uncaught exception marks the run `ERROR`, and it isn't recovered.
- Thoughtworks notes that durable execution [cannot make a retry safe](https://martinfowler.com/articles/durable-execution-agents.html) (2026-11-10).

**Design (inference)**
- Make each model call, search and fetch its own step.
- Key each call on run, logical step and input hash. Write a "started" row first, then save the response, usage and provider request ID.
- A crash between the provider finishing and your save can still cost twice. I couldn't confirm official idempotency-key support for Anthropic or OpenAI generation calls.
- OpenAI [background mode](https://developers.openai.com/api/docs/guides/background) narrows this gap: save the response ID, then poll or use webhooks (n.d.).

## Streaming, cancellation and steering

- DBOS [`readStream` accepts an offset](https://docs.dbos.dev/typescript/reference/methods) (n.d.). Stream writes made inside steps [can be duplicated](https://docs.dbos.dev/typescript/tutorials/workflow-communication) (n.d.).
- DBOS cancellation takes effect at the next step unless the running step watches `cancelSignal` (same reference page).
- LangChain replays from `Last-Event-ID` and [queues mid-run messages by default](https://www.langchain.com/conceptual-guides/runtime-behind-production-deep-agents) (vendor, 2026-04-20).

**Design (inference):** store numbered events in Postgres and serve them over SSE. Apply steering between steps. Treat approval as a durable wait and "stop now" as an abort.

## Rate limits, fallback and fairness

- Anthropic's limits are [organization-wide, and cache reads don't count toward default input limits](https://platform.claude.com/docs/en/api/rate-limits) (n.d.). Sharp ramps can also trigger 429s. Spend-cap 429s carry no `retry-after`, so don't retry them.
- Streams can [fail after a 200 response](https://platform.claude.com/docs/en/api/errors) (n.d.).
- DBOS queues support [per-user partitions](https://docs.dbos.dev/typescript/tutorials/queue-tutorial) (n.d.). Their rate limit counts workflow starts, not tokens.
- Vercel's gateway offers [ordered model fallbacks](https://vercel.com/docs/ai-gateway/models-and-providers/model-fallbacks) (2026-12-08).

**Design (inference):** add a shared token-budget limiter per provider, per-user concurrency and spend caps, and a circuit breaker. Switch models only at step boundaries, and record which model answered.

## Data model (inference)

- **runs:** user, status, plan, budget, code and prompt versions
- **steps:** run, logical key, attempt, input hash, output reference, tokens, cost, provider ID
- **events:** run, sequence, type, payload
- **messages/approvals:** steering and decisions
- **sources:** canonical URL, content hash, fetch time, snapshot reference
- **claims:** report version, passage, source
- **reports:** immutable versions

Keep product tables separate from engine tables, and put page bodies in object storage.

## Observability

- DBOS [creates OpenTelemetry spans per workflow and step](https://docs.dbos.dev/typescript/tutorials/logging), with a Langfuse example (n.d.).
- OpenTelemetry's agent conventions are still [marked Development](https://github.com/open-telemetry/semantic-conventions-genai/blob/main/docs/gen-ai/invoke-agent.md) (n.d.), so expect attribute names to change.
- Langfuse is [$29/mo for Core, or self-hosted free](https://langfuse.com/pricing) (n.d.).

## Hosted runtimes

- **Claude Managed Agents:** [beta](https://platform.claude.com/docs/en/managed-agents/overview), with stored event history, steering and interrupts (n.d.). It isn't HIPAA-eligible, and zero data retention applies only to a self-hosted variant. Runtime costs [$0.08 per running hour plus tokens](https://platform.claude.com/docs/en/about-claude/pricing) (n.d.).
- **Gemini Deep Research:** [preview](https://aistudio.google.com/docs/deep-research), 60-minute maximum, plan approval and reconnect (n.d.). It has no custom function tools or structured output, though remote MCP works.

**Inference:** both save work, but tie you to one vendor's models, retention rules and beta changes.

## Published accounts

- **Anthropic:** [resumes from errors, checkpoints regularly, and uses rainbow deployments](https://www.anthropic.com/engineering/multi-agent-research-system). Multi-agent runs used about 15× chat tokens (2025-06-13).
- **Strada:** TypeScript on Temporal, with [extraction retries for up to six hours during outages](https://temporal.io/resources/case-studies/strada) (Temporal case study, 2026-08-27).
- **Duolingo:** [runs agents and evals as Temporal workflows](https://blog.duolingo.com/production-ready-ai-agent-platform/) (2026-08-04).
- **Tavily:** [distilling tool output cut tokens 66%](https://tavily.com/blog/research-en) versus Open Deep Research (vendor claim, 2025-11-24).

I found no independent crash-recovery results for a production deep research product on DBOS, Inngest or Trigger.dev.

## Recommended setup

1. **Core:** API and worker containers in TypeScript, managed Postgres, DBOS and object storage.
2. **Recovery:** pay for Conductor Pro rather than building failure detection.
3. **Deploys:** run old and new workers side by side until old runs drain.
4. **Product layer:** the event log, call ledger, token limiter and source tables above.
5. **Tracing:** OpenTelemetry to Langfuse.
6. **Launch test:** kill workers mid-call, mid-approval and mid-deploy. Count the duplicate paid calls.

If you won't operate workers, choose Inngest, provided runs stay well below 1,000 steps and 32 MiB.

**Outgrow it when any of these holds (my judgment):**
- Several teams or languages share workflows.
- Runs last days, so draining old versions becomes impractical.
- Checkpoint load competes with product queries even after you separate the databases. DBOS claims [about 1,000 workflows or steps per second per Postgres vCPU](https://docs.dbos.dev/architecture), so model quotas will probably bind first.
- You need stronger isolation or multi-region guarantees.

Temporal is then the likely next step. Keeping agent logic in plain functions behind a thin step interface makes that move cheaper.
