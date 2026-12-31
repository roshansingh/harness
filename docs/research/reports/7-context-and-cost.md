# Context and cost control

> Written by a research subagent on 2026-12-30. The sources have not been rechecked.
> "Your baseline" means the harness in this repo on that date. [Back to the design](../README.md)

**Bottom line:** extract notes per page with a cheap model before the text enters any Sonnet history. I estimate about $1.37 for 100 sources, against $4.34 for one growing history. Sub-agents alone save much less.

Undated docs were opened 2026-12-30. "Vendor" marks a company's claims about its own products.

## Prices per million tokens

| Model | Input | 5-min cache write | Cache read | Output |
|---|---|---|---|---|
| Sonnet 5.6 | $2 | $2.50 | $0.10 | $10 |
| Haiku 5.5, prompt ≤100K | $0.10 | $0.125 | $0.01 | $0.50 |
| Opus 5.6 | $4 | $5 | $0.20 | $20 |

- Haiku costs 5x more once a prompt passes 100K tokens. Sonnet's 1M window has no surcharge ([Anthropic](https://platform.claude.com/docs/en/about-claude/pricing)).
- [OpenRouter](https://openrouter.ai/anthropic/claude-sonnet-5.6) lists the same Sonnet rates, though some providers charge $0.11 for cache reads.

## Quality as context grows

- **LOCA-bench:** as the environment grew from 8K to 256K tokens, Opus 4.5 fell from 96% to 14.7% and GPT-5.2 from 72% to 21.3% ([Feb 2026](https://arxiv.org/html/2602.07962)). These are older models on tool tasks, not web research.
- **Counter-evidence:** a nine-model study blames step count, not context length. Bounding the window made decay worse ([abstract only, Aug 2026](https://arxiv.org/abs/2609.01660)).
- **Vendor:** Anthropic says accuracy and recall degrade as tokens grow ([docs](https://platform.claude.com/docs/en/build-with-claude/context-windows)).
- **Gap:** I found no accuracy-by-length curve for Sonnet 5.6, including in a keyword search of its [system card](https://www.anthropic.com/document/claude-opus-5-6-sonnet-5-6-system-card) (Dec 21, 2026).

## Limiting context, and cache effects

- **Notes before history:** nothing cached changes, so the cache survives (inference). Tavily claims 66% fewer tokens than Open Deep Research from passing distilled notes forward ([vendor, Nov 2025](https://tavily.com/blog/research-en)).
- **Editing old results yourself:** avoid this. Sonnet 5.6 returns a 400 by default when replayed thinking follows changed history ([docs](https://platform.claude.com/docs/en/build-with-claude/preserved-thinking/prefix-checks)).
- **Server-side clearing:** allowed, but each clear breaks the cache ([docs](https://platform.claude.com/docs/en/build-with-claude/context-editing)). By my arithmetic, clearing X tokens ahead of Y retained tokens pays back after about 24Y/X turns: ($2.50 − $0.10) ÷ $0.10.
- **Compaction:** cost 32% less on a long run, while clearing cost 4% more ([vendor, Aug 2026, Sonnet 5](https://platform.claude.com/docs/en/about-claude/models/optimizing-for-cost-and-intelligence)). In one demo the summary kept 3/3 headline facts but 0/3 obscure figures ([vendor, Mar 2026](https://platform.claude.com/cookbook/tool-use-context-engineering-context-engineering-tools)), so store quotes and numbers outside it.
- **External notes:** on BrowseComp-Plus, adding memory to clearing raised Sonnet 4.5 from 60.36% to 67.23% ([vendor, Nov 2025](https://assets.claude.com/bf10f64990cfda0ba858290be7b8cc6317685f47.pdf)).
- **Sub-agents:** each has its own cache prefix (inference). Evidence is mixed:
  - Opus 4 leading Sonnet 4 workers beat single-agent Opus 4 by 90.2%. Multi-agent systems used about 15x chat tokens ([vendor, Jun 2025](https://www.anthropic.com/engineering/multi-agent-research-system)).
  - On Deep Research Bench II, one adaptive design scored 55.23 against 51.49 for a single agent, on similar input tokens. Other multi-agent designs used more ([Sep 2026](https://arxiv.org/html/2609.19759)).
  - Anthropic now often favors folding sub-agents into one loop, except for parallel work or context bloat ([vendor, Oct 2026](https://claude.com/resources/articles/building-agents-when-to-fold-subagents-into-your-main-agent-loop)).

## Cheap readers, strong planners

The closest measurement is Anthropic's 22M-token defect search, which is code, not web research ([vendor, Oct–Nov 2026](https://platform.claude.com/docs/en/about-claude/models/optimizing-for-cost-and-intelligence)):

| Setup | F1 | Cost |
|---|---|---|
| Opus 5.5 alone, medium | 0.827 | $200 |
| Opus 5.5 + Sonnet 5.5 workers | 0.831 | $139 |
| Opus 5.5 + Haiku 5.5 workers | 0.677 | $47 |

Inference: give Haiku narrow extraction with verbatim quotes, not judgment. I found no measurement of Haiku 5.5 on per-page web extraction.

## Budgets and stopping

- **Diminishing returns:** Slim with o3 on BrowseComp ([Oct 2025](https://arxiv.org/html/2510.18939v1)). HLE stayed flat at about 31% after 25 turns.

| Turn budget | 25 | 50 | 100 | 150 |
|---|---|---|---|---|
| Score | 32.7 | 45.0 | 53.3 | 56.0 |
| Cost | $0.19 | $0.52 | $0.91 | $1.24 |

- **Early pruning:** simple heuristics cut tokens by up to 73% with little quality loss, and pruning early saved most ([abstract, EMNLP Findings 2026](https://aclanthology.org/2026.findings-emnlp.2218/)).
- **Models judge budgets poorly:** frontier agents keep spending on tasks unlikely to succeed ([abstract, May 2026](https://arxiv.org/abs/2606.00198)). Enforce caps in code.
- **Time cues:** telling Opus 5.5 that time matters and showing elapsed time cut average cost from $1.13 to $0.44 on DRACO, for 4.1 points (vendor, Sep 2026, same cost guide).
- **Scaling rules:** 1 agent with 3–10 calls for facts, 2–4 for comparisons, more than 10 for complex work (vendor, Jun 2025 post above).

Suggested stop rule (inference): end when a batch adds no new supported claims, or at a dollar, source or time cap.

## Published run costs

- **Gemini Deep Research:** $1–3, about 80 searches and 250K input tokens. **Max:** $3–7, about 160 searches and 900K. Most finish within 20 minutes, with a 60-minute cap ([vendor estimates](https://ai.google.dev/gemini-api/docs/deep-research)).
- **Perplexity on WANDR:** $5.20, 3.82M tokens, 14.9-minute median ([vendor, Jul 2026](https://research.perplexity.ai/articles/wandr-benchmark-evaluating-research-agents-that-must-search-wide-and-deep)).
- **Sonnet 5.5 on DeepResearch Bench II:** $1.11, tokens only (vendor, Nov 2026, same cost guide).

## Worked estimate: 100 sources

**Assumptions:** 8,600 tokens per page including search overhead (roughly your 134K ÷ 15), an 8K-token report, and search fees excluded. The same model gives $0.44 for your 15-page run, at the top of your measured range.

**A. One history:** 40 turns, 5K base, 700 output tokens per turn.
- Writes: 893K × $2.50 = $2.23
- Reads: 17.5M × $0.10 = $1.75
- Output: 36K × $10 = $0.36
- **Total: $4.34** (about $37 with no caching)

Context ends near 893K. At this page size, 300 sources (2.58M tokens) cannot fit.

**B. Notes plus 10 sub-agents:**
- Haiku reading: 100 × 9,100 × $0.10/M = $0.09
- Haiku notes: 100 × 600 × $0.50/M = $0.03
- Sonnet sub-agents (5 turns each, 1,400 tokens per source): 205K writes $0.51 + 500K reads $0.05 + 50K output $0.50 = $1.06
- Sonnet lead: 24K writes $0.06 + 48.5K reads $0.005 + 12K output $0.12 = $0.18
- **Total: $1.37**

**Variants of B:**
- Sonnet as the page reader: $1.82 + $0.60 + $1.06 + $0.18 = **$3.67**
- Sub-agents reading raw pages, no extraction: about $3.01 + $0.18 = **$3.19**

**Run time (rough inference):** at your roughly 9 seconds per turn, A takes about 6 minutes. B could take about 2 if fully parallel, before rate limits, stragglers and the longer report.

## Not confirmed

- Whether OpenRouter passes through Anthropic's server-side compaction and context editing. Test this first.
- Quality of A against B on your tasks. Run both on the same questions, checking citation accuracy and lost details.
