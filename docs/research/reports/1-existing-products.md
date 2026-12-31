# Existing deep research products

> Written by a research subagent on 2026-12-30. The sources have not been rechecked.
> "Your baseline" means the harness in this repo on that date. [Back to the design](../README.md)

Pages marked † show no exact date; I opened them 2026-12-30. Most were read through an extraction tool, so check exact wording before quoting it.

## Most decision-relevant findings

1. **OpenAI has retired its dedicated deep research models.** `o3-deep-research` and `o4-mini-deep-research` shut down 2026-07-23; the listed replacement is `gpt-5.6-sol` ([deprecations](https://developers.openai.com/api/docs/deprecations.md)†). The old guide URL now serves a general web search guide, recommending `gpt-6.3-astra` at high or xhigh reasoning for multi-step research ([guide](https://developers.openai.com/api/docs/guides/deep-research)†).
2. **Perplexity made a similar move.** Sonar support ended 2026-09-27, and `sonar-deep-research` maps to Agent API effort `high` ([docs](https://docs.perplexity.ai/docs/sonar/models/sonar-deep-research)†).
3. **Google still sells a named research agent**, with published cost, search and time figures.
4. **A working citation does not mean a supported claim (third party).** Across 11 commercial models, links worked 94–100% of the time, but only 39–77% of cited facts checked out. For two models, accuracy fell about 42% on average as tool calls rose from 2 to 150 ([arXiv, 2026-05-07](https://arxiv.org/html/2605.06635)). It names models, not the consumer products.

## OpenAI

**App** ([help](https://help.openai.com/en/articles/10500283-deep-research-faq)†)
- **Input:** possible clarifying questions, an editable plan, files and read-only connected apps. Sites can be a strict allowlist or merely prioritised.
- **During a run:** live progress; users can interrupt to refine focus or change sources.
- **Output:** cited report with contents, sources used and activity history. Exports to Markdown, Word and PDF.
- **Limits:** plan-dependent, with no current report count given. The 2025 quotas on the launch page look superseded (my inference).
- **Run time:** 5–30 minutes, from the [launch post](https://openai.com/index/introducing-deep-research/) (2025-02-02, updated 2026-02-10).
- **Weaknesses (same post, at launch):** hallucination, trouble telling authoritative sources from rumours, poorly expressed uncertainty.

**API**
- Background jobs support polling, cancel, resumable streams and webhooks ([background](https://developers.openai.com/api/docs/guides/background)†).
- The guide covers up to 100 allowed or blocked domains, `max_tool_calls`, and `url_citation` annotations with character offsets. It advises running public search and private MCP lookups in separate requests.
- Search costs $10 per 1,000 calls plus tokens ([pricing](https://developers.openai.com/api/docs/pricing)†).

## Google Gemini

**App** ([help](https://support.google.com/gemini/answer/15719111)†)
- **Input:** editable plan, files, Gmail, Drive and NotebookLM. Google Search can be deselected.
- **During a run:** users can leave and get notified. Usually 5–10 minutes.
- **Output:** Canvas report, Google Docs export, Audio Overview.
- **Limits:** compute-based, refreshing every 5 hours up to a weekly cap; no report count given ([limits](https://support.google.com/gemini/answer/16275805)†). The Deep Research page still describes daily limits.

**API** ([docs](https://aistudio.google.com/docs/deep-research)†; [announcement, 2026-04-21](https://blog.google/innovation-and-ai/models-and-research/gemini-models/next-generation-gemini-deep-research/))

| | Deep Research | Max |
|---|---|---|
| Searches | ~80 | up to ~160 |
| Estimated cost per task | $1–3 | $3–7 |

- Both are previews with a 60-minute maximum; most tasks should finish within 20.
- Supports plan review, remote MCP, file search, web-off mode, native charts and streamed thought summaries.
- **Gaps:** no structured output or custom function calling.
- Background execution is required. [Cancel](https://aistudio.google.com/api-reference/interactions-api/cancel-interaction-by-id)† covers running background interactions. [Webhooks](https://aistudio.google.com/docs/webhooks)† (preview) cover interactions but don't name Deep Research.
- Google warns of prompt injection and of data exfiltration when private data and browsing are combined.

## Perplexity

**App**
- Asks clarifying questions on broad queries, accepts follow-ups mid-run, and shows sources being read ([help](https://www.perplexity.ai/help-center/en/articles/13600190-what-s-new-in-advanced-deep-research)†).
- Exports Markdown, PDF and DOCX. Limits are monthly and rolling, with no figures given ([help](https://www.perplexity.ai/help-center/en/articles/10738684-what-is-research-mode)†). Connectors work through Computer, its agent product.
- **Old figures:** 2–4 minutes, dozens of searches, hundreds of sources ([launch, 2025-02-14](https://www.perplexity.ai/hub/blog/introducing-perplexity-deep-research)).

**API**
- Effort tiers set the model, tools and step cap: `high` 40 steps, `xhigh` 300; `ultra` adds three researcher agents ([effort](https://docs.perplexity.ai/docs/agent-api/effort)†).
- Background runs support polling, cancel and resumable streams, but not under zero data retention ([background](https://docs.perplexity.ai/docs/agent-api/background-mode)†). I found no webhooks.
- JSON schema output is model-dependent. Domain and date filters and file input are supported. Citations are inline markers matched to `search_results` ([migration](https://docs.perplexity.ai/docs/agent-api/migrate-from-sonar/how-to)†).

## Anthropic Claude Research

**App**
- Searches the web and enabled connectors, without per-use approval. Mobile silently skips connectors. It uses Opus 5.5 (fallback Opus 4.8) regardless of the model selected, and shares normal usage limits ([help](https://support.claude.com/en/articles/11088861-using-research-on-claude)†).
- Typically 5–15 minutes, up to 45; hundreds of sources; citations link to originals ([announcement, 2025-05-01](https://claude.com/blog/integrations)).
- **Design and weaknesses:** a lead agent runs parallel subagents, then a separate citation pass. Multi-agent runs used about 15× chat tokens. Early versions over-spawned agents and favoured content farms; the lead could not steer subagents mid-task ([engineering, 2025-06-13](https://www.anthropic.com/engineering/multi-agent-research-system)).

**API**
- I found no Research endpoint, though no page says so explicitly.
- **Building blocks:** [web search](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool)† costs $10 per 1,000 searches plus tokens, with domain filters and `cited_text` in citations. Managed Agents (beta) offers [interruptible sessions](https://platform.claude.com/docs/en/managed-agents/events-and-streaming)† and [webhooks](https://platform.claude.com/docs/en/managed-agents/webhooks)†.

## Standard versus different

**Documented for all four apps:** multi-step web research, linked citations, private data through connectors, plan-based limits.

**Common but not universal:** long-running API jobs with polling and cancel (OpenAI, Google, Perplexity); report export (same three).

| | OpenAI | Gemini | Perplexity | Claude |
|---|---|---|---|---|
| Editable plan | Yes | Yes | Not found | Not found |
| Clarifying questions | Yes | Not found | Yes | Not found |
| Mid-run steering (app) | Yes | Not found | Yes | Not found |
| Webhooks | Yes | Preview | Not found | Managed Agents beta |
| Schema output | Not confirmed | No | Model-dependent | Not checked |
| Dedicated research API | Retired | Yes | Effort tiers | Not found |

## Design implications (my inference)

- Build on a general model plus tools, with effort tiers and hard caps on searches, time and spend.
- Offer plan review and mid-run steering; neither is universal.
- Verify each claim against its source passage; don't treat more searching as a quality control.
- Separate private-data access from open browsing.
- Schema-validated output is a possible differentiator, given Google's gap.

## Could not confirm

- Current report quotas for any app.
- Current run times for ChatGPT, Perplexity and Claude; their figures date from 2025.
- An explicit stop button in any app, though ChatGPT documents interrupting.
- A search snippet said deep research reached ChatGPT Work and Codex on 2026-09-09; I could not find that entry in the parts of the release notes I read.
