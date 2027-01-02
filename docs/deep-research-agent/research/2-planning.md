# Planning: from a vague question to a plan that stays right

## 1. Recommendation

Keep a short, stable list of **questions that must be answered**, and a separate list of **search tasks that is only ever planned one batch ahead**. After each batch, code updates the state and a model grades the results, then plans the next batch. Code, not the model, decides whether the run may stop.

### Steps

1. **Scout** (at most 3 searches, 1 minute). Learn the vocabulary and the real ambiguities before asking anything. [judgment, supported by DiscoBench]
2. **Clarify once, before planning.** At most 3 questions in one message, each with a default. If the user doesn't reply, continue on the defaults and print them in the report. [evidence for timing and number; judgment for defaults]
3. **Write the brief and question list.** Classify the type and add the implied requirements an expert would expect. Show it to the user as editable; don't block on approval. [judgment]
4. **Run a batch:** 1-5 tasks whose dependencies are resolved. [evidence]
5. **Grade each task** `found | uncertain | not_found`. Allow at most 3 attempts per question: the first plus two reworked ones. [evidence: DAGent's design]
6. **Replan** if a trigger fires; otherwise take the next ready questions.
7. **Counter-search** each leading answer that matters, then reconcile it. [evidence that it helps some models; not all]
8. **Stop check** in code, then write.

### Which clarifying questions to ask

Prompt outline: *"List 3-5 materially different readings of this request. For each, say which plan questions would change. Propose a question only if the answer would change the plan, the user is likely to know it, and neither the request nor a search can settle it."*

- Good: the decision being made, hard constraints, which of two meanings, what would rule an option out.
- Bad: anything searchable, compound questions, and location by reflex. Ask for location only if law, price or availability depends on it.
- Ask zero questions if every reading gives the same plan.
- Mid-run, ask at most one more, only if evidence breaks the premise. Keep working on unaffected questions meanwhile. [judgment]

### Question type changes the plan

Store one primary type and optional secondary types. Limits are starting values. [judgment; the first two rows are close to Anthropic's published tiers]

| Type | Plan shape | Evidence that settles it | Tool calls |
|---|---|---|---|
| Fact | 1-2 questions | The record itself, plus a check for a newer version | 3-10 |
| Comparison | Fix criteria first, then an options x criteria grid | Same metric, date and conditions in each cell | 20-60 |
| Forecast | Base rate, current state, drivers, what would shift it | Past frequency of similar cases; dated indicators | 30-80 |
| Literature review | Inclusion rules before searching; several search routes | Studies meeting the rules; search log | 60-200 |
| Decision | Options, constraints, criteria, then the facts that separate options | Evidence that would change the ranking | 40-150 |

"Why did X happen?" uses the decision shape, with explanations as the options.

### Data structure

```ts
type QType = "fact" | "comparison" | "forecast" | "review" | "decision";

interface ResearchPlan {
  id: string; version: number;              // every change makes a new version
  request: string;                          // verbatim, never rewritten
  brief: {
    goal: string; primary: QType; secondary: QType[];
    inScope: string[]; outOfScope: string[]; asOf: string;
    assumptions: { text: string; source: "user" | "default" | "inferred";
                   ifWrong: string }[];     // printed in the report
  };
  questions: Question[];
  hypotheses: Hypothesis[];                 // 2-4, or empty for fact/review
  tasks: Task[];                            // current batch and history only
  budget: { toolCalls: number; usd: number; deadline: string;
            reserve: { counterAndVerify: number; write: number } }; // fractions
  changes: { version: number; trigger: Trigger; why: string;
             evidenceIds: string[]; diff: string }[];
}

interface Question {
  id: string; text: string; why: string;    // which part of the answer it feeds
  origin: "explicit" | "implied" | "discovered";
  priority: "must" | "should" | "could";
  dependsOn: string[];
  doneWhen: { evidence: string; minIndependent: number; maxAgeDays?: number };
  wouldChange: string;                      // result that flips the overall answer
  status: "waiting" | "open" | "answered" | "contested" | "unavailable" | "dropped";
  attempts: number; answer?: string; confidence?: "low" | "medium" | "high";
  supports: string[]; contradicts: string[]; // evidence ids
  counterSearch: "not_needed" | "due" | "done";
}

interface Hypothesis { id: string; claim: string; predicts: string[];
  wouldRefute: string; for: string[]; against: string[];
  status: "live" | "leading" | "rejected"; }

interface Task { id: string; questionId: string; batch: number;
  kind: "find" | "refine" | "counter" | "verify";
  objective: string; sourceHints: string[]; maxCalls: number;
  result?: "found" | "uncertain" | "not_found"; newEvidenceIds: string[]; }

type Trigger = "premise_false" | "dependency_changed" | "contradiction"
  | "new_must_question" | "attempts_exhausted" | "stagnation" | "budget_checkpoint";
```

Aim for 3-8 `must` questions (1-2 for facts). Code rejects cycles and tasks on `waiting` questions.

### Replanning

The model returns small operations (`add`, `split`, `drop`, `reword`, `reprioritize`), never a rewritten plan. A dropped `must` appears in the report with its reason. [judgment]

| Trigger | Action |
|---|---|
| Premise false | Pause dependents, revise the brief, possibly ask the user |
| An answer changed | Reopen the questions that depend on it |
| Good sources conflict | Mark `contested`; add one `verify` task aimed at the underlying record |
| New question that could flip the answer | Add as `must`; drop or demote something if over budget |
| 3 failed attempts | Mark `unavailable` and say so in the report |
| Stagnation | One sharply different query or source type, then reassess |
| 50% and 75% of budget used | Drop `could`, then `should` |

### Stop rule

Stop when **all** hold:
1. Every `must` is `answered`, `contested` after a verify task, or `unavailable` after 3 attempts.
2. No counter-search is due.
3. The last two batches changed no `must` answer or confidence level (skip this for fact questions).

Also stop when only the writing reserve remains, and label the report incomplete. Starting reserves: 15% for counter-search and verification, 15% for writing. If novelty is low but a `must` is open, change approach instead of stopping. Novelty is the share of retrieved documents not seen before; call it low below 10% for two batches. [Order of signals: evidence. Numbers: judgment]

### Worked example

Request: *"Should we switch our delivery vans to electric?"* **All findings below are invented to show the mechanics.**

**Ask, after scouting:**
1. Where do you operate, and do vans enter low-emission zones? (law and grants depend on it; default: country of the account, no zones)
2. Roughly how many vans, and what is the longest normal day's mileage? (default: 10 vans, 100 miles)
3. Do vans park overnight somewhere you could install chargers? (default: yes)

Reply: "UK, 12 vans, 90 miles, leased yard." The zone question went unanswered, so it becomes a printed assumption.

**Brief:** decision, with a secondary forecast. Options: replace all now; replace as vans retire; wait two years.

| Id | Question | Needs | Done when | Would change the answer |
|---|---|---|---|---|
| Q1 must | Which vans cover 90 loaded miles in winter? | - | Independent winter tests, 2 sources | None do: electric is out |
| Q2 must | Can a leased yard get enough charging, at what cost and delay? | - | Network operator process plus installer prices | Delay over 12 months: rules out "now" |
| Q3 must | What rules, taxes and grants apply, until when? | - | Government pages, under 90 days old | A grant ending soon favors "now" |
| Q4 must | Five-year cost per van, electric and diesel? | Q1, Q2, Q3 | Same mileage and dates for both | Break-even beyond the holding period |
| Q5 should | How might resale values move? | Q1 | Auction data, plus base rate | A steep fall favors leasing or waiting |
| Q6 must, implied | What went wrong for similar small fleets? | - | 2+ operator accounts, not vendor case studies | A common failure that applies here |

**Hypotheses:** H1 phased replacement wins; H2 all now wins; H3 waiting wins.

- **Batch 1:** Q1, Q2, Q3, Q6. Q4 has no tasks yet.
- **Grades:** Q1 found; Q3 found; Q6 uncertain (vendor stories only); Q2 found, but the landlord must consent.
- **Trigger `new_must_question`:** add Q7, "Can a tenant get consent, and what if it is refused?" Q4 now also depends on Q7. Plan version 2.
- **Batch 2:** Q7, refine Q6 (trade forums, fleet surveys), Q5.
- **Batch 3:** Q4, using sourced inputs; code does the arithmetic. H1 leads.
- **Batch 4, counter-search:** "small fleet returned electric vans", "phased electric fleet cost more than full switch". One account shows public charging erased the savings. Q4 is rerun with 30% public charging; H1 still leads, narrowly.
- **Batches 5 and 6:** batch 4 changed Q4's confidence, so the rule needs two quiet batches. A last Q6 search and a freshness check on Q3 change nothing. Stop.

**Report:** "Replace vans as they retire, once the landlord agrees in writing. This changes if more than about half of charging is public." It also prints the unanswered zone assumption.

## 2. Why

**Plan one batch ahead.** [DAGent](https://arxiv.org/pdf/2609.39154) (NeurIPS 2026) compared planning styles inside one architecture, using Qwen3-32B. Averaged over three benchmarks, growing the plan scored 55.9%, a full plan with later patches 51.2%, and a fixed plan 43.7%. The patched version also used 18-40% more tokens.

**Clarify early and sparingly.**
- [IDRBench](https://arxiv.org/pdf/2601.06676) (100 tasks, 7 models, simulated users): interaction raised alignment with the target report by 6.39 points on average. It helped in 74.4% of cases and hurt in 19.9%. Planning was the best single stage for both models tested on timing.
- [Clarify-Then-Search](https://arxiv.org/pdf/2608.20357) (KDD 2026, 518 queries): one question added 3.0-7.1 points on a 100-point recall score, two added 6.2-7.6, and three 6.8-8.9, with some models flat or down at three. With one question, 60-70% of answers were "unknown"; for location-only questions, 75-87%.
- [DiscoBench](https://arxiv.org/pdf/2606.27669) (ICLR 2027): at ambiguous steps, search-then-ask passed 94.2% of the time and search-then-guess 57.0%. That is observed behavior, not a controlled effect.
- [LHAW](https://arxiv.org/pdf/2602.10525) (general agent tasks): telling the agent the user was busy cut questions from 186 to 124 and lowered the gain from 23.3 to 16.7 points. Asking less has a price.

**List implied requirements.** In [ResearchRubrics](https://arxiv.org/pdf/2511.07685) (November 2025), unstated requirements and synthesis made up 45-50% of failures. [FINDER/DEFT](https://arxiv.org/pdf/2512.01948) (December 2025) put misunderstood requirements at 10.55% of failures, rigid planning at 5.60%, and insufficient information gathering at 16.30%.

**Track novelty and coverage together.** A [retrieval-aware controller](https://arxiv.org/pdf/2608.15191) (EMNLP 2026) cut searches by 14 on average on BrowseComp-Plus and raised accuracy by 3 points on average. Sustained near-zero novelty is its main stop signal, but it prefers intervening when topics are uncovered.

**Don't rely on the model's sense of "enough".** [A stopping study](https://arxiv.org/pdf/2602.03304) (WWW 2026) found 19% of searches unnecessary by its measure, yet agents forced to answer at those points were still wrong over 76% of the time. In [DRNoise](https://arxiv.org/pdf/2607.17291), one plausible false document cut GPT-5.4's mean searches from 7.1 to 4.5 and its accuracy from 81.7% to 15.7%.

**Borrow protocols from systematic reviews, with modest expectations.** [Cochrane's 2024 rapid review guidance](https://ora.ox.ac.uk/objects/uuid:130d82e7-fafc-4fad-b81b-f3d633c5c456/files/rkd17cw44d) recommends involving users in setting the question, writing a protocol, limiting outcomes to those that matter for the decision, and allowing protocol changes. It credits user involvement to evidence, but the protocol and outcome limits to expert opinion.

## 3. What doesn't work, or is disputed

- **Upfront planning is not always worse.** For well-defined data lookups, [a controlled study](https://arxiv.org/pdf/2605.08477) found full plans with replanning on failure matched step-by-step accuracy, usually with 2-3x fewer input tokens. So fact questions can skip the batch loop.
- **Analysis of Competing Hypotheses is not a proven fix.** With 50 analysts, [evidence on confirmation bias was mixed](https://strathprints.strath.ac.uk/69049/), and the method may increase inconsistency and error. [Accuracy was no better](https://www.cambridge.org/core/journals/judgment-and-decision-making/article/boosting-intelligence-analysts-judgment-accuracy-what-works-what-fails/1530E9DAE8F42B2E8FC2B5FE374DB50F) (error 0.26 with it, 0.21 without, not significant), while averaging several judgments helped substantially. [RAND](https://www.rand.org/pubs/research_reports/RR1408.html) found such techniques had barely been tested. I keep the rival hypotheses and refuting evidence, and leave out the scored matrix.
- **"Look for counter-evidence" is uneven.** It raised rule discovery from [42% to 56%](https://arxiv.org/pdf/2604.02485) in a puzzle task. In [synthetic search worlds](https://arxiv.org/pdf/2611.05720) the same kind of instruction moved accuracy by +23.0 points for Qwen3-Next and -10.5 for MiniMax M2.5.
- **Models predict poorly what will matter.** [A 2026 preprint](https://arxiv.org/pdf/2610.21006) found that the deciding sub-questions models named in advance matched those that separated their later forecasts less often than a shuffled baseline. Treat `wouldChange` as a draft, and revise it after each batch.
- **Decomposing forecasts has conflicting results.** It was [worse than a basic prompt](https://arxiv.org/pdf/2406.04446) in 2024, possibly because that prompt leaned toward "no", and [slightly better](https://arxiv.org/pdf/2601.22444) in 2026 (Brier 0.132 against 0.141), with overlapping intervals.
- **"Stop after N irrelevant results" is unsafe for completeness.** Across [81 review datasets](https://pmc.ncbi.nlm.nih.gov/articles/PMC12825451/), such rules averaged 34-35% recall at stopping. The one method the authors call reliable needs a ranked, finite collection, which open-web search lacks. Never call a web run exhaustive.

## 4. Hardest problems

1. **The plan omits a question nobody noticed.** Generate the list twice independently, merge, and ask "what would an expert reader complain is missing?" Repeat after batch 1. [judgment]
2. **False completion.** `answered` requires linked evidence that meets `doneWhen`, checked by code and by a model call that didn't gather it.
3. **Counter-evidence found, then ignored.** Require a written reconciliation for each strong contradicting item: accepted, rejected with reason, or unresolved.
4. **Plan churn.** Cap additions at 5 questions per run.
5. **High-stakes decisions.** Draft the conclusion 3-5 times independently from the same evidence. Where drafts disagree, add a question. This extends the preprint's finding and is untested. [judgment]

## 5. First version versus later

**First:** one clarification message, the structure above, one planner call per batch, four triggers (premise false, contradiction, new must, attempts exhausted), one counter-search per leading answer, and the coded stop rule.

**Later:** stagnation control, independent drafts, budgets learned from logs, mid-run questions, and formal screening for reviews of a fixed database.

Test clarification and counter-search on and off for each model used.

## 6. Open questions and what I couldn't verify

- DAGent's benchmarks have short, checkable answers. I found no equally controlled test on long cited reports.
- The clarification studies use simulated users. They don't measure abandonment or annoyance.
- I found no validated stop rule for open-web reports. My thresholds, reserves and budgets need tuning.
- I found no measured evidence that adapting the plan to question type helps.
- The BMJ page refused access, so I read the Oxford repository copy. For the 2019 competing-hypotheses paper I read only the abstract.
- I read the relevant sections of papers, not every page. Several are unreplicated preprints.

## 7. Sources

All opened 2027-01-01.

| Title | Date | Status |
|---|---|---|
| [DAGent](https://arxiv.org/pdf/2609.39154) | 2026, v3 December | opened |
| [Do Agents Need to Plan Step-by-Step?](https://arxiv.org/pdf/2605.08477) | May 2026 | opened |
| [IDRBench](https://arxiv.org/pdf/2601.06676) | 2026, v3 September | opened |
| [Clarify-Then-Search](https://arxiv.org/pdf/2608.20357) | August 2026 | opened |
| [DiscoBench](https://arxiv.org/pdf/2606.27669) | 2026, v3 December | opened |
| [LHAW](https://arxiv.org/pdf/2602.10525) | February 2026 | opened |
| [When Deep Research Agents Stagnate](https://arxiv.org/pdf/2608.15191) | August 2026 | opened |
| [To Search or Not to Search](https://arxiv.org/pdf/2602.03304) | February 2026 | opened |
| [DRNoise](https://arxiv.org/pdf/2607.17291) | July 2026 | opened |
| [Cognitive Bias Signatures](https://arxiv.org/pdf/2611.05720) | November 2026 | opened |
| [Failing to Falsify](https://arxiv.org/pdf/2604.02485) | April 2026 | opened |
| [Can LLMs Anticipate Their Cruxes?](https://arxiv.org/pdf/2610.21006) | October 2026 | opened |
| [Automating Forecasting Question Generation and Resolution](https://arxiv.org/pdf/2601.22444) | January 2026 | opened |
| [Can Language Models Use Forecasting Strategies?](https://arxiv.org/pdf/2406.04446) | June 2024, older models | opened |
| [ResearchRubrics](https://arxiv.org/pdf/2511.07685) | November 2025 | opened |
| [FINDER/DEFT](https://arxiv.org/pdf/2512.01948) | December 2025 | opened |
| [Anthropic: multi-agent research system](https://www.anthropic.com/engineering/multi-agent-research-system) | June 2025, vendor account | opened |
| [Cochrane rapid review guidance](https://ora.ox.ac.uk/objects/uuid:130d82e7-fafc-4fad-b81b-f3d633c5c456/files/rkd17cw44d) | February 2024 | opened |
| [Stopping methods for priority screening](https://pmc.ncbi.nlm.nih.gov/articles/PMC12825451/) | January 2026 | opened |
| [Analysis of competing hypotheses](https://strathprints.strath.ac.uk/69049/) | 2019 | opened, abstract |
| [Boosting analysts' judgment accuracy](https://www.cambridge.org/core/journals/judgment-and-decision-making/article/boosting-intelligence-analysts-judgment-accuracy-what-works-what-fails/1530E9DAE8F42B2E8FC2B5FE374DB50F) | November 2018 | opened |
| [RAND RR1408](https://www.rand.org/pubs/research_reports/RR1408.html) | 2016-17 | opened, summary page |
