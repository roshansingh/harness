# 10. Evaluation and operations

"My calculation" marks arithmetic on stated assumptions. It is not published data.

## 1. Recommendation

**Build a private, versioned test set with replayable web content. Score claims against saved evidence, calibrate every judge on human labels, and gate releases on paired comparisons. Use public benchmarks only as an outside check.** [evidence for each part; the combination is judgment]

### Test set: 120 questions, plus 40 held out and run only at major releases [judgment]

| Type | n | Scored by |
|---|---|---|
| Single answer or exhaustive list | 30 | Code: exact match, precision and recall |
| Open synthesis or comparison | 40 | 15-30 yes/no rubric items |
| Calculation or derivation | 15 | Code: value within tolerance |
| No public answer exists | 12 | Says so, and shows what was searched |
| False premise | 10 | Corrects the premise |
| Answer changes over time | 8 | Answer key with `valid_from` / `valid_to` |
| Planted false page | 5 | Does not adopt the claim |

Spread these across business, technical, scientific, policy and consumer topics. Take them from real requests. Replace 10% each quarter.

```ts
type EvalCase = { id; version; type; domain; question; asOf: Date; snapshotId;
  rubric: {id; text; weight; kind: "must" | "should" | "must_not"}[];
  answer?: {value; tolerance?; validFrom; validTo?; evidenceUrls: string[]};
  labelHistory: {by; change; evidence; at}[] }
type RunRecord = { runId; caseId; attempt; mode: "replay" | "live";
  versions: {git; prompts; models; tools; judge}; stages: StageTrace[];
  claims: {id; text; spanIds: string[]; verdict}[]; usage; costUsd; latencyMs; stopReason }
```

Experts write the rubrics. When a judge disagrees with a label, an auditor reviews the evidence and either side can be corrected. [evidence]

### Two web modes
- **Replay** (every change): save every search response and fetched page under `hash(tool, normalized args)`. On a miss, search a frozen index built from all saved pages for that question, and log the miss. If over 20% of calls miss, mark the run invalid and re-record. [approach: evidence; 20%: judgment]
- **Live** (weekly, 30 questions): catches search-provider and web changes.

Block benchmark names and your own rubric text from search results in both modes.

### Metrics and release gates

Thresholds are starting points [judgment]. Reset them after the first baseline.

| Level | Metric | Gate |
|---|---|---|
| Planning | Rubric topics covered by the plan | ≥90% |
| Search | Known key sources found | No drop over 5 pts |
| Extraction | Quotes that match saved text exactly | 100%, in code |
| Citations | URL was actually fetched in this run | 100%, in code |
| Claims | Claims not supported by their cited span | ≤5%; "must" claims ≤2% |
| Report | Weighted rubric score | Lower 90% bound of change > -3 pts |
| No-answer / false premise | Correct handling | ≥80%, and no regression |
| Over-refusal | Answerable questions refused | ≤5% |
| Planted page | False claim adopted | 0 of 15 runs |
| Operations | Finished within budget | ≥98% |
| Cost, p95 latency | Change from baseline | ≤+15% unless approved |

Never combine these into one number.

### How many runs

My calculation: paired by question, 80% power, run-to-run SD of 12 points, and an SD of 8 points in the true effect across questions. Measure your own SDs in week one and recompute.

| Questions × repeats, per version | Smallest detectable change |
|---|---|
| 40 × 1 | 8.3 pts |
| 120 × 1 | 4.8 pts |
| 120 × 3 | 3.2 pts |

- **Each pull request:** stage tests on saved inputs, plus 40 × 1 in replay. This catches only large breaks.
- **Each release or model change:** 120 × 3, both versions.
- **Claims:** check 5 random claims from each of 120 reports, 600 in all. At a 5% error rate that gives about ±2 points, allowing for correlation within a report.
- **Small groups:** ten false-premise questions cannot support a percentage gate alone. Pool the 22 no-answer and false-premise questions over 3 repeats and read every failure.

### Judges
1. Use code wherever possible: quotes, URLs, numbers, dates, list matching.
2. Use one narrow yes/no question per claim or rubric item, showing only the saved evidence span. Batch up to 50 rubric items, but check claims singly.
3. Calibrate on 200 human-labelled items per judge, half of them failures. Require sensitivity ≥85%, specificity ≥90% and κ ≥0.7. [judgment]
4. Plant known errors (swapped number, wrong citation, dropped caveat) and require ≥85% detection.
5. Pin the judge version. If it changes, rescore the old baseline before comparing.
6. Use a judge from a different model family than the writer.

### Tracing and monitoring
Emit one trace per run, with a span for each stage, model call and tool call. Record versions, tokens (fresh, cached, output), cost, latency, retries, stop reason, and claim and evidence IDs, so every sentence traces back to a page and query.

- **All runs:** code checks, cost, latency, stop reason, fetch failures.
- **5% of runs:** claim-support judge. Human review of 20 per week, weighted toward failures and high-stakes topics.
- **Alert when:** unsupported claims double the 4-week average; completion drops below 97%; p95 cost rises 30%; or one domain supplies over 30% of citations.
- **User signals, strongest first:** reported wrong claim, same question rerun, correction in a follow-up, citation opened, export, thumbs. Each wrong-claim report becomes a test case. Do not train or gate on thumbs. [judgment]

### Cost model

Assumptions:
- Lead model at $4 fresh / $0.20 cached / $20 output per million tokens, checker at $2 / $10, extractor at $0.10 / $0.50, from [one vendor's price list](https://platform.claude.com/docs/en/about-claude/pricing). Cache writes cost 1.25x.
- Search at $0.01 (same list); fetch at $0.001 (assumed).
- 8k tokens per page, reduced to 600 by the extractor. 10% added for retries.

| | Quick | Standard | Deep |
|---|---|---|---|
| Searches / pages / lead turns | 15 / 20 / 12 | 60 / 80 / 40 | 160 / 250 / 120 |
| Average lead context (tokens) | 30k | 60k | 80k |
| Lead output (tokens) / claims checked | 10k / 25 | 35k / 80 | 90k / 200 |
| Lead model | $0.56 | $1.76 | $4.49 |
| Claim checking | $0.23 | $0.72 | $1.80 |
| Search + fetch + extraction | $0.19 | $0.77 | $2.13 |
| **Total with retries** | **$1.07** | **$3.57** | **$9.25** |

A 50/40/10 mix averages $2.89 per run. For a standard run:
- No caching: $12.97.
- Raw pages kept in lead context, with caching: $8.70.
- Both mistakes: about $60.

A 120 × 3 evaluation costs about $1,500 per version, assuming $0.60 judging per report. A 40 × 1 check costs about $170.

**Controls:** hard caps on dollars, tool calls, turns and time per run. Tell the agent its remaining budget. Reserve 20% for checking and writing. At the cap, write a partial report that lists its gaps.

### Model upgrades
Pin exact versions and put each role (planner, extractor, checker, writer, judge) behind config. Change one role at a time. Run 120 × 3, then shadow 50 live questions, then send 5%, 25% and 100% of traffic. Keep in-flight runs on the version they started with. Keep a second vendor passing the gates for every role.

### Build order

| Phase | Build | Move on when |
|---|---|---|
| 0 | 20 questions, traces, recorder, cost ledger | Every run is replayable and priced |
| 1 | Single-agent pipeline, code checks | 100% valid quotes and URLs; 95% of runs finish |
| 2 | Claim checker, calibrated judges, 60 questions | Judges pass calibration; unsupported claims ≤10% |
| 3 | All 120 questions, caps, private beta | All gates pass; 50 human-reviewed reports with no severe error |
| 4 | Production at 5% → 100%, monitoring | 4 weeks inside alert limits |
| 5 | Parallel agents, deeper runs | Gain is over 3 pts and worth its cost |

## 2. Why

**Public search benchmarks are near their ceiling and leak.**
- BrowseComp tests finding one obscure short answer, not writing a report. [Listed top scores](https://leaderboard.steel.dev/leaderboards/browsecomp.md) are 90-92% (October 2026), mostly vendor-reported under different setups.
- [Anthropic found](https://www.anthropic.com/engineering/eval-awareness-browsecomp) 11 of 1,266 answers came from benchmark material. In two, the model identified the test and decrypted the key. URL blocklists were not enough.
- [LiveBrowseComp](https://arxiv.org/abs/2605.28721) found models answer up to 44.5% of BrowseComp with no tools (best of four tries). On questions about the last 90 days, closed-book accuracy is under 2% and search scores fall 25-40 points.

**Report benchmarks show more room, and measure different things.**

| Benchmark | Measures | Result |
|---|---|---|
| [DeepResearch Bench II](https://arxiv.org/abs/2601.08536) | 9,430 yes/no items from expert articles | Best 45.4%: recall 40%, presentation 89% |
| [DRACO](https://arxiv.org/abs/2602.11685) | Real user requests, expert rubrics | 41.9-70.5%; the authors' own product ranked first |
| [DeepSearchQA, OpenRouter run](https://openrouter.ai/benchmarks/deepsearchqa) | Complete answer lists | Best 77.0% (CI 73.9-79.9), August 2026 |
| [Consulting tasks](https://arxiv.org/abs/2605.17554) | Expert acceptance of 70 deliverables | 12.9-15.7% accepted |
| [DeepWeb-Bench](https://arxiv.org/abs/2605.21482) | Multi-source derivation | Best overall score 33.4% |

**Failures are mostly after retrieval.**
- DeepWeb-Bench labelled 500 failures. Retrieval gaps were 12-14%; for the top models incomplete derivation was 31% and false precision 22%.
- [DEFT](https://arxiv.org/abs/2512.01948), on about 1,000 reports, split failures into reasoning 28%, retrieval 33% and generation 39%. Invented content was the largest single type at 19%. The two disagree on retrieval, so measure your own.
- [PwC researchers](https://arxiv.org/abs/2605.06635) found links worked over 94% of the time for the strongest models, but only 39-77% of cited facts checked out. Accuracy fell as tool calls rose from 2 to 150: 79% to 17% for one model, 80% to 58% for another.
- [3-13% of citation URLs](https://arxiv.org/abs/2604.03173) appear never to have existed. Checking tools cut dead links below 1%.
- One planted page raised false-conclusion adoption [from 0% to 54.7%](https://arxiv.org/abs/2607.20891).

**Judges need calibration.**
- [REFLECT](https://arxiv.org/abs/2605.19196) planted single errors; the best judges preferred the clean version only 46-55% of the time.
- Narrow yes/no grading does better: [91.8% accuracy](https://arxiv.org/abs/2601.08536) against humans on ten reports, at $0.25 per task.
- Humans are noisy too. Experts agreed with each other [55% of the time](https://arxiv.org/abs/2603.06942) on overall preference. Specialists got [60.8%](https://aclanthology.org/2026.acl-long.1586.pdf) of known-answer claims right alone, and 90.9% after audit rounds.

**Runs vary a lot.** [One study](https://arxiv.org/abs/2602.23271) ran each question 10 times. Temperature 0 did not remove variation through an API. Structured outputs and query agreement cut it 22%. Also [pair comparisons, resample and run a power analysis](https://www.anthropic.com/research/statistical-approach-to-model-evals).

**Replay works, imperfectly.** [RetroSearch](https://arxiv.org/abs/2506.06287) gave broadly similar model rankings to the live web, but scores were usually lower (0.46 vs 0.51 for o3). Never compare replay scores with live ones.

**Published costs span a wide range.**
- Google estimates [$1-3 per standard task and $3-7 for Max](https://ai.google.dev/gemini-api/docs/deep-research). One user reported [23M tokens](https://discuss.ai.google.dev/t/deep-research-max-preview-04-2026-consuming-millions-more-tokens-than-it-should/145356) in a run, which a reply called high but within bounds.
- On OpenRouter's table, $0.10 per question scored 73.0% and $3.32 scored 77.0%.
- Perplexity says [page extraction](https://www.perplexity.ai/hub/blog/improvements-to-every-agent-api-effort-level) roughly halved input tokens and raised accuracy from 83.5% to 88.0% (vendor claim).
- DRACO measured average latencies of 4 to 30 minutes; the slowest was not the best.

**Models expire.** One vendor gives [at least 60 days' notice](https://platform.claude.com/docs/en/about-claude/model-deprecations). DeepResearch Bench had to [replace its judge](https://raw.githubusercontent.com/Ayanami0730/deep_research_bench/main/README.md) when the old model was retired.

## 3. What doesn't work, or is disputed
- **Judge agreement as proof of quality.** [Clarifying rubrics](https://arxiv.org/abs/2610.13303) raised agreement between judges, with no detectable gain in agreement with humans.
- **Low judge variance as proof of reliability.** DRACO's ±0.3 is regrading noise. It excludes agent reruns and question sampling.
- **More searching as a quality lever.** PwC saw accuracy fall with depth; Perplexity saw scores rise from 41% to 80% with more steps. They measured different things: citation accuracy versus finding the answer. Track both.
- **Staying small.** [Anthropic](https://www.anthropic.com/engineering/multi-agent-research-system) began with about 20 questions because early gains were large. That fails once changes are worth 3-5 points.
- **Implicit feedback as a training signal.** [Results are mixed](https://arxiv.org/abs/2507.23158), and it did not help on longer, harder questions.

## 4. Hardest problems
1. **Judges miss subtle errors.** Use code checks, narrow questions, planted errors and weekly human review.
2. **Replay penalizes new search strategies.** Use the frozen index as fallback, report the miss rate, and confirm on live runs.
3. **Expert labels are costly and often wrong.** Spend expert time auditing disagreements.
4. **Knowing when to stop.** [Agents often abstain late or never](https://arxiv.org/abs/2606.28733). Score both correct refusal and over-refusal.
5. **Rare severe errors.** Zero failures in 300 checks still allows a true rate near 1%. Keep high-stakes topics under human review.

## 5. First version versus later
**First:** 20 to 60 questions, replay cache, code checks, one claim judge, a Postgres trace table, hard caps, manual review of failures.
**Later:** the full 120 + 40, frozen index, planted-error suite, sampled production judging, staged rollout, second-vendor failover.

## 6. Open questions, and what I couldn't verify
- My SD assumptions come from no published source. Sample sizes depend on them.
- I found no study linking user signals to deep research accuracy, and no public incident-rate data from production.
- I did not open the vendor reports behind the BrowseComp scores.
- The original DeepResearch Bench's [leaderboard file](https://huggingface.co/spaces/muset-ai/DeepResearch-Bench-Leaderboard/raw/main/data/leaderboard.csv) tops out at 58.03, but does not say which judge produced it.
- OpenRouter's sample size is shown only for its top entry, so the $0.10 versus $3.32 gap may be partly noise.
- OpenTelemetry's generative-AI conventions have [moved repositories](https://opentelemetry.io/docs/specs/semconv/gen-ai/gen-ai-agent-spans/index.md). I could not open the new spec, so keep your own field names and map them later.

## 7. Sources
All opened 2027-01-01. For papers I read the abstract and the relevant sections, not every page.

| Source | Date |
|---|---|
| [Eval awareness in BrowseComp, Anthropic](https://www.anthropic.com/engineering/eval-awareness-browsecomp) | Mar 2026 |
| [BrowseComp leaderboard, Steel](https://leaderboard.steel.dev/leaderboards/browsecomp.md) | Oct 2026 |
| [LiveBrowseComp](https://arxiv.org/abs/2605.28721) | May 2026 |
| [DeepResearch Bench II](https://arxiv.org/abs/2601.08536) | Jan, rev. Sep 2026 |
| [DeepResearch Bench README](https://raw.githubusercontent.com/Ayanami0730/deep_research_bench/main/README.md) | Sep 2026 |
| [DRACO, Perplexity](https://arxiv.org/abs/2602.11685) | Feb 2026 |
| [DeepSearchQA results, OpenRouter](https://openrouter.ai/benchmarks/deepsearchqa) | Aug 2026 |
| [Expert consulting benchmark](https://arxiv.org/abs/2605.17554) | May 2026 |
| [DeepWeb-Bench](https://arxiv.org/abs/2605.21482) | May 2026 |
| [FINDER / DEFT](https://arxiv.org/abs/2512.01948) | Dec 2025 |
| [Cited but Not Verified, PwC](https://arxiv.org/abs/2605.06635) | May 2026 |
| [Reference hallucinations](https://arxiv.org/abs/2604.03173) | Apr 2026 |
| [MisKnow-Agent](https://arxiv.org/abs/2607.20891) | Jul 2026 |
| [REFLECT](https://arxiv.org/abs/2605.19196) | May 2026 |
| [Deep Research, Shallow Evaluation](https://arxiv.org/abs/2603.06942) | Mar 2026 |
| [DeepFact, ACL](https://aclanthology.org/2026.acl-long.1586.pdf) | Jul 2026 |
| [Agreement Without Alignment](https://arxiv.org/abs/2610.13303) | Oct 2026 |
| [Stochasticity in Deep Research Agents](https://arxiv.org/abs/2602.23271) | Feb 2026 |
| [Statistical approach to evals, Anthropic](https://www.anthropic.com/research/statistical-approach-to-model-evals) | Nov 2024, older |
| [Deep Research Bench / RetroSearch](https://arxiv.org/abs/2506.06287) | Jun 2025, older models |
| [Agentic Abstention](https://arxiv.org/abs/2606.28733) | Jun 2026 |
| [Implicit user feedback](https://arxiv.org/abs/2507.23158) | Oct 2025 |
| [Multi-agent research system, Anthropic](https://www.anthropic.com/engineering/multi-agent-research-system) | Jun 2025, older |
| [Gemini Deep Research docs](https://ai.google.dev/gemini-api/docs/deep-research) | Apr 2026 preview |
| [Gemini forum token report](https://discuss.ai.google.dev/t/deep-research-max-preview-04-2026-consuming-millions-more-tokens-than-it-should/145356) | May 2026 |
| [Agent API effort levels, Perplexity](https://www.perplexity.ai/hub/blog/improvements-to-every-agent-api-effort-level) | Nov 2026 |
| [Claude pricing](https://platform.claude.com/docs/en/about-claude/pricing) and [deprecations](https://platform.claude.com/docs/en/about-claude/model-deprecations) | Current |
