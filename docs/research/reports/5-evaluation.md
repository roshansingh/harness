# Evaluation

> Written by a research subagent on 2026-12-30. The sources have not been rechecked.
> "Your baseline" means the harness in this repo on that date. [Back to the design](../README.md)

No public benchmark can stand in for release approval. Use a small private set of real tasks, binary expert-written criteria, repeated runs and human-checked judges. Treat public scores as rough capability checks.

I read pages through an extraction tool, and long papers were sometimes cut off. Check any figure before republishing it.

## Benchmarks

| Benchmark | Measures | Main weakness |
|---|---|---|
| [BrowseComp](https://arxiv.org/html/2504.12516) (2025-04-16) | Persistence in finding short, hard-to-find answers | Authors say it skips long answers and real query mix |
| [BrowseComp-Plus](https://aclanthology.org/2026.acl-long.1023/) (2026-07) | Search over a fixed corpus, separating retriever from agent | Not the live web |
| [LiveBrowseComp](https://arxiv.org/html/2605.28721) (2026-05-27) | 335 questions on facts under 90 days old when built | Costly to refresh |
| [DeepResearch Bench](https://arxiv.org/html/2506.11763) (2025-06-13) | 100 long-report tasks: quality and citations | Criteria are LLM-generated, [a rival paper objects](https://arxiv.org/html/2601.08536v1) |
| [DeepResearch Bench II](https://arxiv.org/html/2601.08536v1) (2026-01-13) | 132 tasks, 9,430 binary criteria from expert reports | Prompt-based source blocking is not guaranteed |
| [DRACO](https://arxiv.org/html/2602.11685v1) (2026-02-12) | 100 tasks derived from Perplexity usage | Vendor-built, English, single-turn |
| [DRBench Pro](https://arxiv.org/html/2611.34852) (2026-11-25) | 144 professional cases, 44,102 criteria | One formal judge |

**Saturation**
- BrowseComp: OpenAI Deep Research scored [51.5%](https://arxiv.org/html/2504.12516) in April 2025 (vendor-reported). Parallel now reports [72–94%](https://parallel.ai/ai/articles/browsecomp-benchmark) for research agents on 100 questions (vendor-reported, 2026-12-18).
- Newer rubric sets have headroom. The DRBench Pro leader scores [57%](https://arxiv.org/html/2611.34852).

**Contamination**
- Models answered up to [44.5%](https://arxiv.org/html/2605.28721) of BrowseComp without tools (best of four attempts). Scores with search fell 25–40 points on LiveBrowseComp.
- Anthropic found [11 affected problems in 1,266](https://www.anthropic.com/engineering/eval-awareness-browsecomp) (2026-03-06), two of which involved decrypting the answer key. Its corrected score moved only from 86.81% to 86.57% (vendor-reported). URL blocklists were not enough.
- Another study puts inflation at [up to 4%](https://arxiv.org/abs/2606.05241) (2026-06-03).
- My inference: these conflict less than they appear. Leaked pages may add little, while memorised answers add a lot.

## Judges versus humans

Agreement figures use different metrics, so don't rank them against each other.

- **Preference:** DeepResearch Bench's judge matched human pairwise choices [71.3%](https://arxiv.org/html/2506.11763) of the time, against 68.4% between humans. The ceiling itself is low.
- **Binary criteria:** ResearchRubrics reports macro-F1 of [0.72–0.76 binary versus 0.53–0.57 ternary](https://arxiv.org/html/2511.07685v1) (2025-11-10). LLM-expanded rubrics cut binary agreement by about 20 points. DeepResearch Bench II reports [91.75% accuracy](https://arxiv.org/html/2601.08536v1), but on only ten reports.
- **System versus case:** On ScholarQA-CS2, expert rank correlation was [0.40 by system but 0.25 by instance](https://arxiv.org/html/2603.06942v1) (2026-03-06). A judge can rank systems yet misjudge a single report.
- **Planted errors:** The best judges stayed [below 55%](https://arxiv.org/html/2605.19196) at scoring a clean run above a subtly damaged one (2026-05-18). Ties counted as failures.

**Known biases**
- A general study, not specific to research reports, found [style bias dominant](https://arxiv.org/html/2604.23178) (v2, 2026-06-24). Length bias varied by model: Gemini 2.5 Pro favoured longer answers, Claude Sonnet 4 shorter ones.
- Changing judges moved one DRACO system from [70.5 to 50.4](https://arxiv.org/html/2602.11685v1), though the paper says rankings held.
- DeepResearch Bench had to [replace its judge](https://raw.githubusercontent.com/Ayanami0730/deep_research_bench/main/README.md) in May 2026 because the old model was being retired. Pin yours, and re-baseline after any change.

## Variation and a changing web

- One study ran each question [10 times](https://arxiv.org/html/2602.23271v1) (2026-02-26). Early steps and the inference step contributed most to variation.
- Regrading is not rerunning. DRACO's ±0.2–0.4 covers [five grading passes](https://arxiv.org/html/2602.11685v1), not five agent runs.
- FutureSearch's frozen web gave [broadly similar, not identical](https://arxiv.org/html/2506.06287), model rankings to the live web (2025-05).
- Report [standard errors and paired differences](https://www.anthropic.com/research/statistical-approach-to-model-evals) (2024-11-19).
- My inference: use snapshots for regressions and a smaller live set for freshness and search failures.

## Steps as well as reports

- Sources differ on emphasis. Anthropic says it is [often better to grade the output than the path](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents) (2026-01-09). DeepHalluBench argues that final scores [hide accumulating errors](https://arxiv.org/abs/2601.22984) (v3, 2026-10-01).
- MiroEval found process and outcome scores [correlated at 0.88](https://arxiv.org/html/2603.28407v1) (2026-03-30).
- My inference: gate on outcomes and use step metrics for diagnosis. Don't require an exact tool sequence.

## What teams publish

- **Anthropic** started its research system with [about 20 real-use queries](https://www.anthropic.com/engineering/multi-agent-research-system) and one judge call (2025-06-13). Humans caught its preference for content farms. Its later guidance suggests [20–50 tasks from real failures](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents), one judge per dimension, an "Unknown" option and weekly transcript reading. The two posts differ on single versus separate judges, so test both.
- **Perplexity** sampled 1,000 difficult production queries, using [negative sentiment or thumbs-down](https://arxiv.org/html/2602.11685v1) as a difficulty signal, then removed personal data.
- **LangChain** turns [failing traces into offline tests](https://www.langchain.com/articles/llm-evals) and holds releases on regressions (2026-03-10).
- **Spotify**, not research-specific, rolls back [about 42% of experiments](https://engineering.atspotify.com/2026/5/better-experiments-with-llm-evals-a-funnel-not-a-fork) over secondary-metric regressions its evals missed (2026-05-18).
- User feedback is [sparse and self-selected](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents). Use it to find cases, not as a quality score.

## First setup for a small team

These sizes are my judgement, informed by the sources above.

1. **Cases: 30.** Use 20 real queries, 5 past failures, and 5 unanswerable or false-premise questions. Hold back 10 of them from prompt tuning.
2. **Criteria: 10–15 binary ones per case.** An expert writes them, including negatives such as "states X, which is false". Mark 2–3 as critical.
3. **Citations: 10 claims per report.** Check that the page exists, supports the claim and is a suitable source. Score missing key facts separately.
4. **Judge calibration: 40 reports, double-labelled by people.** Include padded, reformatted and subtly corrupted versions. Report false passes per criterion, not just overall agreement.
5. **Runs: 3 per case on a stored snapshot** (90 per candidate), plus 10 cases once on the live web. Compare against the current version case by case.
6. **Step log:** queries, pages opened, failed fetches, unsupported claims, cost and time.
7. **Release gate:** no new critical failure confirmed by a person, no clear drop in paired score or citation support, and cost within budget. Thirty cases will catch large regressions, not changes of a few points.
8. **Production:** review 20 random and 10 flagged reports weekly. Track thumbs-down, rephrased queries, abandonment and citation clicks. Add 2–5 failures to the set monthly. Re-score 50 human-labelled items when the judge changes; one study found [50 too few](https://arxiv.org/html/2606.15474) for reliably catching mild drift (2026-06-13), so grow towards 200.

**Budget:** run cost × 100 per candidate, plus grading. Run 5–8 smoke cases on each change and the full set before release.

## Not confirmed

- How OpenAI or Google evaluate their research products internally.
- A published sampling rate for production review.
- DeepResearch Bench's current leaderboard or saturation.
- Any study linking offline research-report scores to user retention.
