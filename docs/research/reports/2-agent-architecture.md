# Agent architecture

> Written by a research subagent on 2026-12-30. The sources have not been rechecked.
> "Your baseline" means the harness in this repo on that date. [Back to the design](../README.md)

**Bottom line:** keep one research agent and fix its context handling and stopping rule. Fan out only when a test shows it helps. Write from a claim store, not from raw history.

Everything cited below was opened. "Self-tested" means the authors evaluated their own system.

## Single vs. multi-agent

**For multi-agent**
- [Anthropic, 2025-06-13](https://www.anthropic.com/engineering/multi-agent-research-system) (self-tested, internal eval): an Opus 4 lead with Sonnet 4 subagents beat single-agent Opus 4 by 90.2%. Multi-agent used about 15× chat tokens, against about 4× for single agents. Token use alone explained 80% of BrowseComp variance.
- [ArcticSwarm, Snowflake, v2 2026-11-11](https://arxiv.org/abs/2609.01870) (self-tested, Qwen 3.5-27B, BrowseComp-Plus): 82.6%, against 48.4% for its single agent at 0.05× the tokens. Majority voting over 20 single runs at equal tokens reached 62.5%.

**Against**
- [Google Cloud/Cambridge, 2026-12-17](https://arxiv.org/abs/2612.28759) is the most relevant test because it optimizes both sides. It is a new preprint, and the authors built the single agents.
  - **BrowseComp-Plus, 4× budget:** multi-agent minus single-agent was +15.8 points on Qwen3-235B, +5.4 on Sonnet 4.6, +1.6 on Sonnet 5 and −0.3 on Gemini 3.8 Flash. The last two are not significant.
  - **Cost and latency:** on Sonnet 5 and Gemini 3.8 Flash, multi-agent cost 1.2–1.6× as much, but p90 latency was 0.68–0.88×.
  - **WideSearch, Sonnet 5:** a single agent with a notebook and compaction scored 49.5 row F1 at $3.14. An optimized multi-agent system scored 43.9 at $8.94.
- [Google/MIT, v3 2026-04-08](https://arxiv.org/abs/2512.08296): on BrowseComp-Plus, centralized coordination gained 0.2% and decentralized 9.2% (relative). Centralized gained 80.8% on decomposable finance tasks. Centralized token overhead was 285%.
- [Tran & Kiela, v2 2026-04-11](https://arxiv.org/abs/2604.02460) (abstract only): single agents match or beat multi-agent on multi-hop reasoning at equal thinking tokens.

**Vendor guidance**
- [Anthropic, 2026-01-23](https://claude.com/blog/building-multi-agent-systems-when-and-how-to-use-them): multi-agent typically costs 3–10× single-agent tokens, and a well-prompted single agent often matches it.
- Cognition moved from "fragile" ([2025-06-12](https://cognition.com/blog/dont-build-multi-agents)) to accepting multi-agent when writes stay single-threaded ([2026-04-22](https://cognition.com/blog/multi-agents-working)). Its evidence is mostly from coding.

**Inference:** the sources mostly reconcile. Subagents help when a model stops early or plateaus, and they force more compute to be spent. Anthropic's 90.2% was not reported as budget-matched.

## Delegation, duplication, stopping

- **Delegation:** Anthropic gives each subagent an objective, output format, tool and source guidance, and boundaries. Vague briefs caused duplicate searches. Its scaling is 1 agent for simple facts, 2–4 for comparisons and 10+ for complex work.
- **LangChain defaults:** [5 concurrent researchers, 6 supervisor iterations, 10 tool calls each](https://raw.githubusercontent.com/langchain-ai/open_deep_research/main/src/open_deep_research/configuration.py) (undated). [Its prompts](https://raw.githubusercontent.com/langchain-ai/open_deep_research/main/src/open_deep_research/prompts.py) (undated) prefer one subagent, and stop a researcher when its last two searches return similar information.
- **GPT Researcher:** [the code](https://raw.githubusercontent.com/assafelovic/gpt-researcher/master/gpt_researcher/skills/deep_research.py) (undated) stops on depth only, with no saturation check. The [README](https://github.com/assafelovic/gpt-researcher) (undated) claims about $1.30 per deep run.
- **Early stopping:** in the December study, the single agent audits its draft for unverified constraints, then resumes searching until confident or out of budget.

## Passing findings back

- **References:** Anthropic has subagents store outputs externally and return lightweight references.
- **Cleaned findings:** [LangChain, 2025-07-16](https://www.langchain.com/blog/open-deep-research) has each subagent clean its findings before returning them.
- **Compact notes plus recall:** [DAGent, v3 2026-12-13](https://arxiv.org/abs/2609.39154) (self-tested, Qwen3-32B) passes compact notes and keeps full traces for recall. Removing the notes cost 6.9 points on average; removing the traces cost 3.0.
- **Shared store:** in ArcticSwarm, letting every agent read the shared board from the start cost 3.8 points, because teams locked onto early wrong candidates.

## Replanning

- DAGent grows its plan one batch at a time. Committing a full plan and patching it scored 4.0–5.3 points lower and used 18–40% more tokens. A fixed plan with no replanning lost 10–14 points.
- [Deep Researcher Reflect Evolve, 2026-01-28](https://arxiv.org/html/2601.20843) reflects on the plan each loop and stops at 90% judged progress. It reports no ablation.

**Inference:** treat the approved questions as a fixed contract and the searches beneath them as revisable. Changing the questions should go back to the user.

## Report writing

Sources disagree here:
- **One writer:** LangChain found parallel-written sections "disjoint" and moved to one-shot writing. It published no numbers.
- **Sections, isolated:** [STORM's code](https://raw.githubusercontent.com/stanford-oval/storm/main/knowledge_storm/storm_wiki/modules/article_generation.py) (undated) writes sections in parallel without seeing each other. [The paper](https://arxiv.org/abs/2402.14207) (v2 2024-04-08) reports a 25% absolute gain in organization over an outline-driven RAG baseline, but does not isolate parallel writing.
- **Sections, targeted evidence:** [WebWeaver, v3 2025-10-07](https://arxiv.org/html/2509.13312) (self-tested) compared section-wise writing with loading all evidence. Citation accuracy rose from 86.73 to 93.37 and readability from 43.82 to 49.79.
- **Sections from claims:** [ClaimWriter, Salesforce, 2026-08-12](https://arxiv.org/abs/2608.28643) (self-tested) replaced only the writer in three systems. On LangChain's, unsupported claims fell from 27.1% to 8.8%, while readability dropped 3.8 points.

**Inference:** evidence selection seems to matter more than the number of writers. One author going section by section, then a coherence pass, should capture most of both benefits. I found no test of that exact design.

## Not confirmed

- No budget-matched single vs. multi-agent comparison on long-form report quality. The strongest evidence is short-answer or table tasks, and BrowseComp-Plus uses a fixed corpus.
- Raw scores for Anthropic's 90.2%.
- LangChain's current approach: its [repo](https://github.com/langchain-ai/open_deep_research) was archived 2026-08-21.

## Recommended architecture

1. **One lead research agent** with prompt caching and compaction. In the December study, 83–96% of Claude single-agent input came from cache, so resending history costs less than it appears.
2. **External evidence store:** claim, verbatim quote, URL, date, question ID and conflicts. Full pages stay recallable.
3. **Per-question loop:** search, record, audit gaps, then revise the next searches. Stop when every question is supported or marked unresolved, new searches add nothing, or the budget runs out.
4. **Gated fan-out:** 2–4 read-only subagents, one level deep, only for independent questions where latency matters or the model stops early. They write to the store and don't read peers' findings at first.
5. **One writer**, section by section from the store, then a coherence pass and a claim-level citation check.

Before enabling step 4 by default, compare both modes at equal spend on your own tasks, scoring claim support, coverage, cost and p90 latency.

**Strongest argument against it:** the case for a single agent rests largely on one two-week-old preprint, using tuned agents on tasks unlike your reports. A 3–6 question plan is already decomposed, which is where parallel agents should do best. One agent may under-research later questions: in that study, Sonnet 5 made about 10, 4 and 3 calls across three phases in one context, against 12–13 per separate subagent. If your model does this despite per-question budgets, make fan-out the default.
