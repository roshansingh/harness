# 1. Organization of the deep research system

> **Correction, added after review:** the "When to Use Subagents" table below compares one agent with the
> paper authors' own system. Three other multi-agent systems in that paper scored 48.40, 53.44 and 54.43,
> so it doesn't show that four agents beat one in general.

## 1. Recommendation

Build a **code-owned state machine around a shared evidence database, with a model-driven research stage in the middle**. One lead model plans. One to four researcher loops gather evidence in separate contexts, one level deep. A fresh-context checker verifies, and one writer writes. Models propose; code validates, commits, limits and ends.

Start each run with one researcher, and add more only when the plan contains independent questions. At equal budget, the measured benefit of several agents on web research is small. Their real advantages are spending more compute, keeping contexts clean and, on some tasks, saving time.

### Components

```
user <-> INTAKE (model) --brief--> COORDINATOR (code: states, budget, leases, stop rules)
                                      |  ^
                     plan/ledger view |  | plan patches, task proposals
                                      v  |
                                   LEAD (model, rebuilt from the database each round)
                                      |
                        validated tasks (database rows)
                     +----------------+----------------+
                     v                v                v
                RESEARCHER 1     RESEARCHER 2  ...  max 4   (model loops, no children)
                     |                |                |
                     +--- evidence, claims, gaps ------+
                                      v
      INGEST (code: schema, quote match, URL dedup) --> DATABASE (single source of truth)
                                      |
                     CHECKER (model, fresh context) --verdicts, conflicts--> DATABASE
                                      |
                     WRITER (one model) --> AUDIT (code + checker) --> report
```

| Component | Kind | Input | Output | Owns |
|---|---|---|---|---|
| Intake | model, 1-2 calls | user question | `Brief` or questions for the user | scope |
| Coordinator | code | all rows | state changes, leases | order, budget, retries, ending |
| Lead | model, one call per round | brief, plan, coverage table, conflicts, past queries | `PlanPatch`, `Task[]`, or `propose_finish` | what to ask next |
| Researcher | model loop with tools | one `Task`, brief, related claims | `Evidence[]`, `Claim[]`, `Gap[]` | how to find it |
| Ingest | code | researcher submissions | accepted or rejected rows | integrity |
| Checker | model, fresh context | claim plus its passages | verdict, conflict record | whether support is real |
| Writer | one model | brief, checked claims, conflicts, gaps | report with claim IDs | wording and structure |
| Audit | code + checker | draft | pass, or a list of defects | release gate |

Choices:
- Fixed outer stages, free inner search. **[evidence]**: this is the common shape of [Anthropic](https://www.anthropic.com/engineering/multi-agent-research-system), [LangChain](https://www.langchain.com/blog/open-deep-research), [Onyx](https://onyx.app/blog/building-the-best-deep-research) and [NVIDIA](https://docs.nvidia.com/aiq-blueprint/2.2.1/architecture/agents/deep-researcher.html).
- Maximum four researchers, depth one. **[evidence]** for the cap on one benchmark; **[judgment]** as a general default.
- Parallel tool calls inside each researcher, about three per turn, before adding researchers. **[evidence]**
- Split by question, never by job title (no "searcher agent" passing to a "reader agent"). **[evidence]**
- A single writer. **[evidence]**
- Code has final say on finishing. **[judgment]**, supported by stopping studies below.

### Data shapes

```ts
type Brief = { question; audience; scope; exclusions; asOf; assumptions: string[]; depth: 'quick'|'standard'|'deep' }
type Question = { id; text; critical: boolean; dependsOn: id[];
  doneWhen: string[];            // checkable, e.g. "2022-2026 figures from a primary source"
  status: 'open'|'answered'|'conflicted'|'unanswerable' }
type Task = { id; questionId; objective; boundaries: string; doneWhen: string[];
  kind: 'explore'|'fill_gap'|'resolve_conflict'; budget: {toolCalls; tokens; deadline};
  status: 'queued'|'leased'|'done'|'partial'|'failed'; attempt: number }
type Evidence = { id; taskId; sourceId; canonicalUrl; passage; locator; retrievedAt }
type Claim = { id; questionId; text; scope: {entity; period; unit; geography};
  links: {evidenceId; relation: 'supports'|'contradicts'}[];
  status: 'unchecked'|'supported'|'contested'|'rejected' }
type PlanPatch = { baseVersion: number; add: Question[]; close: {id; reason}[]; rationale: string }
type QueryLog = { taskId; query; newSourceIds: id[] }
```

### Control flow

1. **CLARIFY.** Ask at most one round of questions, and only if the answer changes the plan. If there is no reply, record assumptions and continue.
2. **PLAN.** The lead writes 3-8 questions with `dependsOn` and `doneWhen`. Code rejects cycles, missing criteria and duplicates.
3. **DISPATCH.** Select questions whose dependencies are closed. Researchers = `min(4, ready independent questions)`. Dependent chains stay with one researcher.
4. **RESEARCH.** Each researcher loops until its criteria are met or its budget ends. It submits evidence as it goes, not only at the end.
5. **INGEST.** Code confirms each passage exists in the stored page, merges duplicate URLs, and logs queries.
6. **ASSESS.** The checker updates claims. Code recalculates coverage and novelty. The lead sees the new ledger and proposes changes.
7. **DECIDE.** Code applies the stop rules, in the order below; otherwise return to step 3.
8. **WRITE, AUDIT.** One writer. Allow at most two repair passes. A missing fact may reopen research once, if budget remains.
9. **END** as `complete`, `complete_with_gaps`, `cancelled` or `failed`. Never report a crash as completion.

### Stop rules

| Order | Condition | Action |
|---|---|---|
| 1 | User cancels, or hard cost/time limit reached | stop; write from checked claims if possible |
| 2 | Remaining budget reaches the 25% reserve | stop research, go to writing |
| 3 | All critical questions answered and no open critical conflicts | finish |
| 4 | Lead proposes finishing, but a critical question is open | reject once and name the gap; then allow with the gap disclosed |
| 5 | Two consecutive rounds add under 10% new relevant sources *and* close no criteria | one forced change of search strategy; if still dry, mark `unanswerable` |
| 6 | Round limit: quick 1, standard 3, deep 6 | finish with gaps |

All thresholds are **[judgment]** starting points to tune. Tool-call budgets per researcher: quick 10, standard 15, deep 25.

### Sharing context and avoiding conflict

- Everyone receives the brief, the list of sibling tasks with boundaries, and relevant *checked* claims. Nobody receives another researcher's transcript. **[judgment]**
- Before a search, a tool checks the shared query log and returns existing sources for near-identical queries. Overlap is allowed for deliberate independent confirmation. **[judgment]**
- Researchers cannot overwrite claims. Opposing evidence is attached to the same claim. Code compares entity, period, unit and geography first, since many "contradictions" are scope differences. A real one creates a `resolve_conflict` task. If unresolved, the report states both sides. **[judgment]**, with typed links supported by Argus.
- Handover is by **database records**. Large pages are stored as files and referenced by ID. Messages carry only IDs and short status. **[evidence]** for references; **[judgment]** for a database over files.

### Prompt outlines

- **Lead:** "Here are the brief, coverage table, conflicts and queries tried. Propose the fewest tasks that would change the answer. Give objective, boundaries and done-when. Do not answer the question. If finishing, list each critical question with its claim IDs."
- **Researcher:** "Answer only this task. Siblings cover X and Y. Submit passages with each claim. Report what you failed to find. Do not infer beyond a passage."
- **Checker:** "You did not do this research. Does the passage support the claim as scoped? Look for reasons it does not."

## 2. Why

**Equal-budget comparisons are lukewarm on multi-agent.**
- The most relevant study is [Google/MIT, April 2026](https://arxiv.org/pdf/2512.08296): 260 configurations with matched compute. On BrowseComp-Plus, a central orchestrator gained **+0.2%** over one agent, peer-to-peer +9.2%, and isolated agents **-35%**. On financial analysis, the central design gained +80.8%. On sequential planning, all multi-agent designs lost 39-70%.
- [Tran and Kiela, April 2026](https://arxiv.org/pdf/2604.02460) matched thinking tokens (100-10,000) on FRAMES and MuSiQue. One agent generally matched or beat multi-agent designs. The order reversed when context was heavily corrupted. This tested reasoning without live search.
- [PACE, November 2026](https://arxiv.org/pdf/2611.17610) audited nine studies: against sampled or budget-matched baselines, multi-agent averaged **-0.042**. It did not test parallel tools.

**With more spending, multi-agent does help research.**
- [Anthropic](https://www.anthropic.com/engineering/multi-agent-research-system) (June 2025, vendor claim) reported +90.2% over one agent on an internal test, but multi-agent runs used about 15 times chat tokens versus 4 times for agents. Token use alone explained 80% of BrowseComp variance.
- [HTN-Orchestrate](https://arxiv.org/pdf/2610.22195) (October 2026) scored 89.73% on BrowseComp, versus 87.28% for a flat team and 73.93% for a single ReAct agent. I found no equal-token control.

**Small, shallow teams do best.** [When to Use Subagents](https://arxiv.org/pdf/2609.19759) (October 2026) tested Deep Research Bench II with DeepSeek-V4-Pro:

| Setup | Score | Input / output tokens |
|---|---|---|
| Single agent | 51.49 | 2,805M / 7M |
| 4 agents, depth 1 | **55.23** | 2,745M / 20M |
| 6 agents, depth 1 | 53.74 | 6,312M / 32M |
| 4 agents, depth 3 | 52.21 | 2,993M / 21M |

**Parallel tools capture part of the gain cheaply.** [Salesforce](https://arxiv.org/pdf/2602.07359) (February 2026; 100 BrowseComp questions) found three calls per turn gave 68% accuracy at $65.7 and 904 s, versus 66% at $102.5 and 1,523 s for one call.

**Plans should adapt.** In HTN-Orchestrate's 200-question ablation, deciding all tasks upfront cut accuracy from 92.0% to 90.5% and raised median time from 25.2 to 30.0 minutes. In [an enterprise system](https://aclanthology.org/2026.acl-industry.116.pdf) (ACL 2026), replacing the dependency graph with sequential steps cut quality from 82.09 to 76.40 and raised time from 47 to 222 minutes.

**Shared state should be structured and filtered.**
- [Argus](https://arxiv.org/pdf/2605.16217) (May 2026) gives its coordinator an evidence graph, not transcripts. With identical search results, structure plus support/contradict labels added 5.2 points over plain text. It compressed 25.6M search tokens into a 21.5K view. Its coordinator was specially trained, so expect less from prompting.
- [Learning to Share](https://arxiv.org/pdf/2602.05965) (ICML 2026) found that admitting every step to shared memory saved time but lowered accuracy.

**Stopping needs explicit criteria and outside control.**
- Removing completion criteria from the enterprise system cut quality from 82.09 to 73.67, as it stopped early.
- Conversely, [RAAC](https://arxiv.org/pdf/2608.15191) (August 2026) found most iterations added little. An external controller using novelty and coverage cut search calls by 33% on average, for about 10% extra latency, with accuracy equal or better. Its BrowseComp-Plus coverage signal used the benchmark's own criteria, which production lacks.

**One writer.** LangChain dropped parallel section writing because reports were "disjoint". [Cognition](https://cognition.com/blog/multi-agents-working) (April 2026) likewise finds multi-agent works when writes stay single-threaded and reviewers start with clean context.

## 3. What doesn't work, or is disputed

- **Role-based splits.** Anthropic's [January 2026 guidance](https://claude.com/blog/building-multi-agent-systems-when-and-how-to-use-them) describes role-split agents spending more tokens coordinating than working, and estimates 3-10 times the tokens of a single agent.
- **Isolated researchers merged at the end.** This was the worst design on BrowseComp-Plus.
- **"Four is the limit" is disputed.** Argus improved through 64 searchers, at 64 times the search tokens. Anthropic suggests more than ten for complex work.
- **"Multi-agent is always faster" is false.** Anthropic claims up to 90% time savings on complex queries, yet its later guidance says such systems often take longer overall.
- **Draft-first research is a credible rival.** Google's [TTD-DR](https://arxiv.org/pdf/2507.16075) (July 2025) revises a draft after each search; adding this raised its LongForm Research win rate against OpenAI from 60.9% to 69.1%. [WebThinker](https://arxiv.org/pdf/2504.21776) also interleaves drafting. I prefer a claim ledger because prose can hide unsupported statements **[judgment]**. A working outline could capture some of the benefit.
- **Single trained agent.** [OpenAI](https://openai.com/index/introducing-deep-research/) describes one model trained end to end, which is hard to copy without training.

## 4. Hardest problems

1. **False completion.** The lead declares success too early. Require claim IDs per critical question and let code check them. Code can confirm that links exist, not that `doneWhen` is truly met; the checker judges that.
2. **Errors disguised as completion.** In [open_deep_research](https://github.com/langchain-ai/open_deep_research/blob/main/src/open_deep_research/deep_researcher.py), the supervisor's exception handler contains `or True`, so *any* research error ends the phase and proceeds with existing notes. Use distinct terminal states.
3. **Bad decomposition.** Re-plan after every round, use versioned patches, and keep dependent work together.
4. **Confident but wrong researcher reports.** Pass passages, not just summaries, and verify before sharing.
5. **Stragglers.** Anthropic notes one slow worker can block all others. Use deadlines, accept partial results, and assess after all workers return or the deadline passes.

## 5. First version versus later

**First:** coordinator, Postgres, one lead, one researcher with three parallel tool calls, one checker, one writer. Use the full schema and stop rules from day one. Then allow up to three researchers in synchronous rounds.

**Later:** start tasks as each worker finishes; learned one-versus-several routing; live user steering; larger teams for list-building tasks.

**Gate for adding agents:** run both setups on the same questions with the same *total* token and dollar limits, including lead and checker costs. Keep multi-agent only for question types where it wins.

## 6. Open questions and limits

- I found no equal-token comparison on long cited reports scored for factual accuracy. This is the main evidence gap. The Google/MIT study describes matching by iterations in one place and by total tokens in another.
- No source measured how well prompts alone prevent duplicate work, or tested my conflict procedure.
- Gemini's [documentation](https://aistudio.google.com/docs/deep-research) confirms editable plans and background runs; Perplexity's [February 2026 post](https://www.perplexity.ai/hub/blog/evaluating-deep-research-performance-in-the-wild-with-the-draco-benchmark) confirms only search, browser and code tools. Neither discloses its orchestration.
- Many 2026 papers are preprints, and I read key sections, not whole papers. Web pages were read through an extraction tool, so check wording before quoting.

## 7. Sources

All opened 2027-01-01.

| Title | Date | Status |
|---|---|---|
| [Anthropic: multi-agent research system](https://www.anthropic.com/engineering/multi-agent-research-system) | 2025-06-13 | opened |
| [Anthropic: when and how to use multi-agent systems](https://claude.com/blog/building-multi-agent-systems-when-and-how-to-use-them) | 2026-01-23 | opened |
| [LangChain: Open Deep Research](https://www.langchain.com/blog/open-deep-research) | 2025-07-16 | opened |
| [open_deep_research source](https://github.com/langchain-ai/open_deep_research) | main branch | opened (raw files) |
| [Onyx: building deep research](https://onyx.app/blog/building-the-best-deep-research) | 2026-02-17 | opened |
| [NVIDIA AI-Q deep researcher 2.2.1](https://docs.nvidia.com/aiq-blueprint/2.2.1/architecture/agents/deep-researcher.html) | undated | opened |
| [Cognition: Multi-agents, what's working](https://cognition.com/blog/multi-agents-working) | 2026-04-22 | opened |
| [Cognition: Don't build multi-agents](https://cognition.com/blog/dont-build-multi-agents) | 2025-06-12; partly superseded by the above | opened |
| [OpenAI: Introducing deep research](https://openai.com/index/introducing-deep-research/) | 2025-02-02, updated 2026-02-10 | opened |
| [OpenAI cookbook: Deep Research API](https://developers.openai.com/cookbook/examples/deep_research_api/introduction_to_deep_research_api) | 2025-06-25, archived | opened |
| [Gemini Deep Research docs](https://aistudio.google.com/docs/deep-research) | undated | opened, partly read |
| [Perplexity: DRACO](https://www.perplexity.ai/hub/blog/evaluating-deep-research-performance-in-the-wild-with-the-draco-benchmark) | 2026-02-04 | opened |
| [Towards a Science of Scaling Agent Systems](https://arxiv.org/pdf/2512.08296) | 2026-04 version | opened |
| [Single-Agent LLMs Outperform Multi-Agent Systems](https://arxiv.org/pdf/2604.02460) | 2026-04 | opened |
| [PACE](https://arxiv.org/pdf/2611.17610) | 2026-11 | opened |
| [When to Use Subagents](https://arxiv.org/pdf/2609.19759) | 2026-10 | opened |
| [HTN-Orchestrate](https://arxiv.org/pdf/2610.22195) | 2026-10-20 | opened |
| [Wide and Deep](https://arxiv.org/pdf/2602.07359) | 2026-02-10 | opened |
| [Argus](https://arxiv.org/pdf/2605.16217) | 2026-05 | opened |
| [Learning to Share](https://arxiv.org/pdf/2602.05965) | 2026-06 version | opened |
| [Retrieval-Aware Agent Control (RAAC)](https://arxiv.org/pdf/2608.15191) | 2026-08 | opened |
| [Enterprise deep research, ACL industry](https://aclanthology.org/2026.acl-industry.116.pdf) | 2026 | opened |
| [TTD-DR](https://arxiv.org/pdf/2507.16075) | 2025-07 | opened |
| [WebThinker](https://arxiv.org/pdf/2504.21776) | 2025-04 | opened |
| [STORM](https://arxiv.org/pdf/2402.14207) | 2024-02, older | opened; its outline stage helped, but editors found unsupported connections between facts |
