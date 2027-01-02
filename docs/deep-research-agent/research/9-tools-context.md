# 9. Tools, agent loop, context and safety

## 1. Recommendation

Build one small agent loop that is reused for every role. Each role gets a fixed set of at most seven tools. Conversations are append-only. When one gets long, end it and start a new one rebuilt from the database; never edit history in place. Agents open pages by reference, never by a URL they wrote themselves. The harness, not the prompt, enforces stopping, budgets and network access.

### Tools

| Tool | Parameters | Returns | Limits (starting values) | Who |
|---|---|---|---|---|
| `search` | `queries[1-3]`, `after?`, `domains?` | `ref`, title, site, date, snippet per hit | 10 hits/query | Researcher, Checker |
| `open_page` | `ref`, `goal?`, `cursor?` | `page_id`, passages with offsets, outgoing `ref`s, `next_cursor` | 10,000 characters/call | Researcher, Checker |
| `find_in_page` | `page_id`, `pattern` | matches with surrounding text and offsets | 10 matches | Researcher, Checker |
| `lookup` | `source` (enum), `query`, `filters?` | typed rows, each with a `ref` | 20 rows | Researcher, Checker |
| `record_evidence` | `page_id`, `quote`, `claim`, `question_id`, `stance` | `evidence_id` or a precise rejection | quote 600 characters | Researcher, Checker |
| `query_evidence` | `question_id?`, `text?`, `ids?`, `detail` | compact cards | 20 cards | All but Extractor |
| `run_code` | `code`, `evidence_ids[]` | `calc_id`, stdout, files | 30 s, 512 MB, 4k tokens out | Analyst |
| `update_plan` | `ops[]`, `plan_version` | new version, open questions | version check | Lead |
| `ask_user` | `question`, `options`, `default` | answer, or default after timeout | 1 batch, before research starts | Lead |
| `finish` | role-specific schema | accepted, or list of gaps | 1 rejection, then accepted as partial | All but Extractor |

- "Read more" is `open_page` with a cursor, not another tool. [judgment]
- Specialist data sits behind one `lookup` tool with an enum, so adding a source does not add a tool. [judgment]
- There is no interactive browser in version 1. `open_page` falls back to headless rendering inside the harness. [judgment]
- Separate search, open and find tools. [evidence]
- The Extractor is a single model call with no tools. The Writer has only `query_evidence` and `finish`, so it has no network access. [judgment, following [published isolation patterns](https://arxiv.org/html/2506.08837)]
- Tools save state and return a handle plus a short result. Full pages go to storage. `record_evidence` checks that the quote exists at the stored page before accepting it. [evidence for handles; judgment for the check]

```ts
type Role = "lead" | "researcher" | "extractor" | "checker" | "analyst" | "writer";
type Trust = "trusted" | "untrusted";

interface ToolDef<I, O> {
  name: string;
  description: string;              // when to use, when not to, one example
  input: JsonSchema;                // common subset; always re-validated in code
  roles: readonly Role[];
  effect: "read" | "write_state" | "network" | "execute" | "user";
  parallelSafe: boolean;
  timeoutMs: number;
  maxResultTokens: number;
  outputTrust: Trust;
  idempotencyKey(i: I, c: ToolCtx): string;
  execute(i: I, c: ToolCtx): Promise<ToolResult<O>>;
}

type ToolResult<O> =
  | { ok: true; data: O; stored?: string[]; truncated?: { cursor: string; hint: string } }
  | { ok: false; code: "INVALID_INPUT" | "NOT_FOUND" | "BLOCKED" | "TIMEOUT" | "RATE_LIMIT"
        | "REPEAT" | "BUDGET" | "POLICY"; message: string; hint: string; retryable: boolean };

interface ToolRegistry {
  register<I, O>(t: ToolDef<I, O>): void;
  forRole(r: Role): readonly ToolDef<any, any>[];   // stable order, fixed for a segment
  run(call: ToolCall, c: ToolCtx): Promise<ToolResult<unknown>>;
}

interface ModelAdapter {
  readonly id: string;              // provider + exact model version
  readonly caps: {
    contextTokens: number; parallelTools: boolean; forcedTool: boolean;
    strictSchema: boolean; historyBound: boolean;   // edits can invalidate reasoning
    cache: "automatic" | "breakpoints" | "none";
  };
  countTokens(r: ModelRequest): Promise<number>;
  generate(r: ModelRequest, s: AbortSignal): Promise<ModelTurn>;
}
interface ModelRequest {
  system: string; tools: readonly ToolDef<any, any>[]; history: readonly Entry[];
  toolMode: "auto" | "none" | { force: string };
  outputSchema?: JsonSchema; maxOutputTokens: number; effort: "low" | "medium" | "high";
}
interface ModelTurn {
  text: string; calls: ToolCall[];
  stop: "done" | "tools" | "max_tokens" | "refusal" | "context_full";
  usage: { input: number; cacheRead: number; cacheWrite: number; output: number; usd: number };
  native: { adapterId: string; blob: unknown };     // replay unchanged, never parse
}
type Entry =
  | { kind: "input"; text: string }
  | { kind: "assistant"; turn: ModelTurn }
  | { kind: "tool_results"; results: { callId: string; body: string; trust: Trust }[] };
```

### Loop

```text
runAgent(task):
  seg = newSegment(task)                       // system + tools + brief + state from DB
  loop:
    if cancelled: return checkpoint
    if over budget (turns | tokens | usd | time): return forceFinish(seg, "budget")
    if seg.tokens > segmentLimit(model):        // only between turns
        seg = newSegment(task); continue
    append "budget left: ..." to the newest message when it changes materially
    turn = generate(seg) with retries; persist(turn) BEFORE running tools
    if stop == max_tokens: discard turn, retry once with larger limit, else forceFinish
    if stop == refusal: fallback model in a NEW segment, else return partial
    if stop == context_full: seg = newSegment(task); continue
    if no calls: append reminder "call finish or a tool"; second time -> forceFinish; continue

    calls = validate(turn.calls)                // schema, role, budget, URL policy
    for each call, by hash(tool, canonical args):
        seen once   -> return pointer to the earlier result
        seen twice+ -> REPEAT error; loopStrikes++
    results = run parallelSafe calls together (max 3), the rest in order
    append exactly one result per call, in call order; persist

    useless = no new evidence accepted AND no new relevant page opened
    dryTurns = useless ? dryTurns + 1 : 0
    if loopStrikes >= 3 and not resetUsed: seg = newSegment(task); resetUsed = true
    else if loopStrikes >= 3 or dryTurns >= 5: return forceFinish(seg, "no progress")
    if finish accepted: return result

forceFinish(seg, reason):
  one call, toolMode none, outputSchema = finish schema, budget reserved at start
  on invalid output: one repair call, then build the partial result from the DB in code
  result.status = "partial"; include reason and unanswered questions
```

Starting limits per researcher: 40 turns, 3 parallel calls falling to 1 late in the run, 10% of budget held back for the finish. [judgment, informed by evidence below]

**Retries.** The harness retries network failures twice with jitter, and model rate limits or server errors five times. The model sees only the final error, with a hint. Bad arguments go straight back to the model. Writes use idempotency keys. [judgment]

### Context

1. **Keep results small on arrival.** Trim before first sending; this never disturbs history. [evidence]
2. **Never edit a live segment.** System prompt, tool list and earlier messages stay byte-identical. Changing facts go in a new message at the end. [evidence]
3. **Reset at about 50k tokens, tuned per model (test 30k, 50k and 100k).** The new segment contains: brief, assigned questions, evidence cards with IDs, queries already tried with outcomes, pages opened, dead ends, open gaps, and a note of at most 300 words on the current lead. All but the note is generated from the database. [resetting: evidence; rebuilding from a database: judgment]
4. **Use sub-agents to isolate reading**, returning evidence IDs rather than prose. [evidence for references; see topic 1 for when to split]

### Models

Configure a model per role: strong for Lead and Writer, mid-priced for Researcher, cheap for Extractor, and preferably a different model family for Checker. Change models only at a segment boundary. [judgment]

Use a plain schema subset: objects, arrays, strings, numbers, enums, every field required, nullable instead of optional. Validate again in code. [judgment]

### Safety

- **References only.** The harness maps each `ref` to an exact URL that came from the user, a search result or a fetched page. Model-written URLs are refused. [evidence]
- **One network gateway.** It allows only HTTP(S), blocks private and cloud-metadata addresses, pins DNS, re-checks every redirect, sends no cookies or credentials, and rate-limits per domain. [partly evidence]
- **Keep private data away from the open web.** A run with user files uses two researchers: one reads the files without web access; the other browses without the files. Queries derived from private material need user approval. [judgment]
- **Page text is data.** Put it only in tool results. Delimiters and warnings are a minor extra, not a control. [evidence]
- **Code runs in a microVM** with no network, no secrets, a fresh disk each run, and only the named evidence as input. URLs in its output do not become `ref`s. [judgment]
- **The report is an exit too.** Render only links held in the evidence store; strip remote images and raw HTML. [judgment]

## 2. Why

**Tools**
- OpenResearcher held the model (GPT-OSS-120B) fixed on BrowseComp-Plus. Accuracy was [43.86% with search only, 56.39% with open added, 62.17% with find added](https://arxiv.org/html/2603.20278v1). Find also cut tool calls and tokens (March 2026).
- Slim, with separate search and browse tools, reached [56% on BrowseComp with 76 tool calls; Search-o1 reached 48% with 306](https://arxiv.org/html/2510.18939v1) at similar cost (o3, 2025).
- Fewer visible tools improve selection. Claude Sonnet 4.6 chose correctly [93.1% of the time with about 2 tools shown, 87.1% with 5](https://arxiv.org/html/2605.24660). But end-to-end accuracy was slightly better with 5 (73.3% versus 71.7%), because the shorter list sometimes omitted the right tool.
- Showing every tool on ToolBench fell only [from 100% at 15 tools to 94.4% at 640](https://arxiv.org/html/2607.15593). About ten distinct tools is therefore not a crisis; overlap and prompt size matter more.
- Anthropic recommends [merging tools, paging results and writing errors that say how to recover](https://www.anthropic.com/engineering/writing-tools-for-agents). It also advises [storing sub-agent output and passing references](https://www.anthropic.com/engineering/multi-agent-research-system).

**Loop**
- Parallel calls help, up to a point. With GPT-5 medium on 100 BrowseComp tasks, [one call per turn scored 70% in 49.8 turns; three scored 73% in 21.0](https://arxiv.org/html/2602.07359v1) (150-turn cap). Starting at three and tapering scored 74%, against 68% for a constant three. Samples are small.
- Agents do not stop on their own evidence. In a controlled question-answering test, [five of seven models answered on at most 7% of questions after five results they had judged useless](https://arxiv.org/html/2610.06191). Harness enforcement improved average success by 2.6-9.7 points for the four main open models and Claude Haiku 4.5; stating the rule in the prompt did not match it. Combining enforcement with a stated budget did at least as well as either alone, so show remaining budget too. My "dry turn" test is a cheaper proxy for their model-judged version.
- Compressing history can cause loops: Qwen3-8B's loop rate rose [from 29.0% to 57.3% under summarization](https://arxiv.org/html/2610.19376). This is why tried queries must survive a reset. (Coding-style tasks, small model.)

**Context**
- All three fixed strategies beat no management on BrowseComp for three models. [Accuracy, 200 tasks](https://arxiv.org/html/2603.27490):

| Model | None | Discard all | Keep last 5 | Summary |
|---|---|---|---|---|
| GPT-OSS-120B | 39.5 | 50.5 | 52.5 | 48.0 |
| DeepSeek-v3.2 | 43.5 | 58.0 | 52.0 | 48.5 |
| Tongyi-DR-30B | 48.0 | 58.0 | 53.0 | 55.0 |

- Those runs triggered at 20-40% of a 128k window, about 26k-51k tokens. That is the basis for my 50k default.
- Anthropic reports [29% better performance from clearing old results, 39% with memory added, and 84% fewer tokens in a 100-turn test](https://claude.com/blog/context-management). These are internal vendor figures (September 2025).

**Caching and reasoning**
- Current Claude models tie reasoning to everything before it. If your code clears or rewrites an earlier message, [Opus 5.6 and Sonnet 5.6 return a 400 error by default](https://platform.claude.com/docs/en/build-with-claude/preserved-thinking/prefix-checks). Anthropic's own server-side clearing is exempt.
- OpenAI says that [from GPT-6.2, changing the conversation prefix causes reasoning to be dropped](https://developers.openai.com/api/docs/guides/reasoning).
- DeepSeek [returns a 400 if `reasoning_content` is missing when tools are used](https://api-docs.deepseek.com/guides/thinking_mode). Gemini's stateless mode requires [all thought blocks back unchanged](https://aistudio.google.com/docs/thinking). Hence the opaque `native` blob.
- Claude cache reads cost [0.025-0.1x normal input and five-minute writes 1.25x](https://platform.claude.com/docs/en/build-with-claude/prompt-caching). My arithmetic at 0.1x: clearing C tokens with S tokens after them pays back after about 11.5 x S/C turns. Clearing 40k before a 10k tail takes 3 turns; clearing one 3k result before a 30k tail takes 115. Clear rarely and in bulk.
- Cache entries become usable only once the first response starts, so send one request before fanning out identical prefixes.

**Safety**
- In a small test (qwen2.5:7b), [delimiters left data theft at 100% and a hardened prompt at 67%; a domain allowlist gave 0%](https://arxiv.org/html/2602.22450). Attackers were not adaptive.
- Adaptive attacks beat [most of 12 published defences more than 90% of the time](https://arxiv.org/html/2510.09023).
- Two vendors restrict the URL itself. Anthropic's fetch tool accepts [only URLs already in the conversation](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-fetch-tool). OpenAI auto-fetches [only URLs already seen by an independent crawler](https://openai.com/index/ai-agent-link-safety), noting that trusted domains can redirect.

## 3. What doesn't work, or is disputed

- **Summarizing as the default.** Untrained self-summary cut GLM-4.5-Air [from 32.56% to 11.56% but raised Kimi-K2 from 18.56% to 30.44%](https://arxiv.org/html/2605.30785). Context policy must be tested per model.
- **Masking old results every turn.** On SWE-bench Verified it [halved cost and matched summarization](https://arxiv.org/html/2508.21433). That was coding, in 2025, and Gemini 2.5 Flash with thinking lost 4 points. Done client-side, it now conflicts with history-bound reasoning.
- **Resetting too often.** In Slim, halving the summary interval dropped BrowseComp from 50% to 40% (50 tasks, so noisy).
- **Blocking repeats as a cure.** With a blocker, Qwen3-8B [still proposed a repeat in 71.3% of tasks](https://arxiv.org/html/2610.19376). Blocking saves money but does not change behaviour, hence the reset or finish.
- **Letting code call tools.** Anthropic reports [37% fewer tokens](https://www.anthropic.com/engineering/advanced-tool-use) (vendor figure). I defer it because it puts untrusted pages, code and network access in one place.

## 4. Hardest problems

1. **A reset loses something important.** Save evidence as it is found, carry failures as well as findings, and replay recorded runs with forced resets to measure the loss.
2. **Injected text still reaches the researcher.** Assume it can be fooled. Limit it to reading and proposing evidence; the Checker re-reads sources independently. This contains theft, not false content, which belongs to topics 5 and 6.
3. **References still leak a little.** A hostile page can offer many links and learn from which one is opened. Keep secrets out of context, cap opens per domain, and log chains.
4. **Search queries are an exit.** They reach the search provider. Screen them in private-data runs.
5. **Vendor behaviour changes.** Run contract tests per adapter: tool round trip, parallel results, replay after restart, forced finish, truncation, refusal.

## 5. First version versus later

**First:** the loop above, two model adapters, eight tools (leave out `lookup` and `run_code`), segment resets, references, network gateway, full event log.

**Later:** `run_code`, then `lookup` sources; per-model reset tuning; vendor-side clearing as an optional adapter feature; parallel context branches (AgentSwing gained 2.5-7.5 points over the best fixed strategy on BrowseComp, with extra calls); an isolated interactive browser without logins; tool search only if the list passes roughly 30.

## 6. Open questions and gaps

- I found no direct test of rebuilding context from an evidence database. It combines tested ideas and should be the first ablation.
- Most context results use short-answer benchmarks, not long cited reports.
- The 50k reset, five dry turns, three strikes and size limits are starting values.
- I did not verify OpenAI's full schema limits, or Gemini's rules for parallel calls and missing signatures; the pages I read did not cover them.
- A [2026 sandbox study](https://arxiv.org/html/2606.08433) found isolation classes differ clearly, but patch delay ranged from 0 to over 471 days. It ranks no overall winner, so check how quickly a vendor patches.
- A full split between control and data (CaMeL) cost [2.82x input tokens](https://arxiv.org/html/2503.18813) in its tests. I did not find it tested on open-ended research.

## 7. Sources

All opened 2027-01-01. "Part" means I read selected sections or an extracted summary, not the whole document. Undated documentation is marked "live".

| Source | Date | Opened |
|---|---|---|
| [AgentSwing](https://arxiv.org/html/2603.27490) | Mar 2026 | opened, main text |
| [OpenResearcher](https://arxiv.org/html/2603.20278v1) | Mar 2026 | opened, part |
| [Lost in the Maze (Slim)](https://arxiv.org/html/2510.18939v1) | Oct 2025 | opened, part |
| [AdaCoM](https://arxiv.org/html/2605.30785) | May 2026 | opened, part |
| [The Complexity Trap](https://arxiv.org/html/2508.21433) | Oct 2025 (v3) | opened, part |
| [W&D parallel tool calling](https://arxiv.org/html/2602.07359v1) | Feb 2026 | opened, part |
| [Judged Useless, Queried Anyway](https://arxiv.org/html/2610.06191) | Oct 2026 | opened, part |
| [DeLoop](https://arxiv.org/html/2610.19376) | Oct 2026 | opened, part |
| [How Many Tools Should an LLM Agent See?](https://arxiv.org/html/2605.24660) | Jun 2026 (v2) | opened, part |
| [Scalable LLM Agent Tool Access in the Cloud](https://arxiv.org/html/2607.15593) | Jul 2026 | opened, part |
| [Silent Egress](https://arxiv.org/html/2602.22450) | Feb 2026 | opened, part |
| [The Attacker Moves Second](https://arxiv.org/html/2510.09023) | Oct 2025 | opened, part |
| [CaMeL](https://arxiv.org/html/2503.18813) | 2025 | opened, part |
| [Design Patterns for Securing LLM Agents](https://arxiv.org/html/2506.08837) | Jun 2025 | opened, part |
| [AI Code Sandboxes](https://arxiv.org/html/2606.08433) | Jun 2026 | opened, part |
| [Writing tools for agents](https://www.anthropic.com/engineering/writing-tools-for-agents) | Sep 2025 | opened, part |
| [Multi-agent research system](https://www.anthropic.com/engineering/multi-agent-research-system) | 2025, exact date not checked | opened, part |
| [Advanced tool use](https://www.anthropic.com/engineering/advanced-tool-use) | Nov 2025 | opened, part |
| [Claude context management](https://claude.com/blog/context-management) | Sep 2025 | opened, part |
| [Claude: prefix checks](https://platform.claude.com/docs/en/build-with-claude/preserved-thinking/prefix-checks) | live | opened |
| [Claude: changing tools or instructions](https://platform.claude.com/docs/en/build-with-claude/preserved-thinking/change-tools-or-instructions) | live | opened |
| [Claude: prompt caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching) | live | opened, part |
| [Claude: structured outputs](https://platform.claude.com/docs/en/build-with-claude/structured-outputs) | live | opened |
| [Claude: web fetch tool](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-fetch-tool) | live | opened |
| [OpenAI: reasoning](https://developers.openai.com/api/docs/guides/reasoning) | live | opened, part |
| [OpenAI: prompt caching](https://developers.openai.com/api/docs/guides/prompt-caching) | live | opened, part |
| [OpenAI: structured outputs](https://developers.openai.com/api/docs/guides/structured-outputs) | live | opened, part |
| [OpenAI: link safety](https://openai.com/index/ai-agent-link-safety) | Jan 2026 | opened, part |
| [DeepSeek: thinking mode](https://api-docs.deepseek.com/guides/thinking_mode) | live | opened, part |
| [Gemini: thinking](https://aistudio.google.com/docs/thinking) | live | opened, part |
