# 5. Validating evidence and claims

## 1. Recommendation

Keep two verdicts on every claim and never merge them. **Support** asks whether the cited passage says this. **Truth** asks whether the world agrees. Run support on every claim. Run truth checks only on claims that matter or look risky. Validate claims *before* writing, then check each written sentence against its claim. [judgment, informed by DeepFact]

### Data shapes

```ts
type Claim = {
  id: string; text: string;              // one self-contained sentence, not atomised further
  kind: 'fact'|'number'|'causal'|'comparison'|'forecast'|'opinion';
  slots: { entity: string; metric?: string; definition?: string; value?: number; unit?: string;
           asOf?: string; period?: string; geography?: string; population?: string };
  evidence: { passageId: string; quote: string; stance: 'supports'|'refutes' }[];
  calc?: { expression: string; inputs: { name: string; passageId: string; raw: string; value: number }[] };
  importance: 0|1|2|3;                   // 3 = the conclusion changes if this is wrong
};
type SupportVerdict = 'full'|'partial'|'none'|'contradicted'|'unreadable';
type TruthVerdict = 'corroborated'|'single_origin'|'contested'|'refuted'|'not_checked';
type OriginCluster = { id: string; passageIds: string[]; originUrl?: string;
  links: ('wire_credit'|'press_release'|'same_owner'|'cites_same_source'|'near_duplicate'|'low_entity_novelty')[];
  independence: 'shown'|'unproven' };
type Conflict = { claimIds: string[];
  type: 'date'|'definition'|'scope'|'unit'|'rounding'|'opinion'|'error'|'unresolved'; resolution?: string };
type Check = { claimId: string; step: string; verdict: string; missing?: string; model?: string; promptVersion: string };
```

### Pipeline, cheapest first

| # | Step | Applies to | Method | Pass rule |
|---|---|---|---|---|
| 1 | Citation exists | all | Code: the URL or passage ID is in the run's fetch log | Exact match. Otherwise delete the citation. |
| 2 | Quote exists | all | Code: normalise whitespace, quotes and dashes, then find the quote in the stored page | Exact match, or ≥0.95 similarity **with every number, name and negation identical** |
| 3 | Numbers and dates | claims with either | Code: parse values, convert units, recompute `calc` | Equal within half a unit of the last stated digit |
| 4 | Support | all | Small LLM judge, one claim per call, fresh context | `full` |
| 5 | Origin clustering | claims with ≥2 sources | Code, plus one tracing step (below) | Yields the independent-origin count |
| 6 | Conflict detection | claims sharing entity + metric | Code compares slots, then an LLM assigns the type | No `unresolved` |
| 7 | Second support judge | importance ≥2, or step 4 gave `partial` | Different model, blind to the first verdict | Agreement. Otherwise step 9. |
| 8 | Counter-evidence search | risk score ≥4 | Query the claim, its negation, and "criticism / correction / retraction / updated" | No credible refutation |
| 9 | Deep check | step 7 disagreements, `contested` claims, importance 3 | Agent reads full documents, gives verdict + rationale | Evidence-backed verdict |

Steps 1-4 are [evidence]. Their exact thresholds, and the gates on 7-9, are [judgment] to tune on your own labelled claims.

**Risk score** [judgment]: importance (0-3), +2 if only one origin, +2 if causal or comparative, +1 if numeric, +1 if fast-changing, +2 if contested, +2 if medical, legal, financial or safety. Cap steps 8-9 at about 15 claims a run, highest score first. Mark skipped ones `not_checked`.

**Step 4 prompt outline** [evidence for the design, judgment for the wording]:
- Input: the claim, the quote, about 300 words either side, page title and date. Withhold the report draft and the writer's reasoning.
- "Topical relevance is not support. Check separately: subject, predicate, quantity, date, population, strength (may/does, correlates/causes), attribution."
- "If any part is unsupported, answer `partial` and name the part. Use only this text."
- Output: verdict, the exact supporting words, the missing part.

**Step 5 clustering** [evidence for the signals, judgment for combining them]. Link two sources if any of these hold:
- they share a wire credit, press release or owner
- they cite the same study or dataset
- 5-gram Jaccard is ≥0.6 after removing boilerplate
- fewer than 40% of the later page's named entities are new

Connected components are clusters. For each important claim, follow "according to" links for up to five hops and cite the origin if it can be read. Show a judge **one passage per cluster**. Independence defaults to `unproven`; it becomes `shown` only with distinct data, distinct named witnesses or distinct methods.

**Step 6 conflict rules** [evidence for the types, judgment for the actions]:
- Different `asOf`: use the newer value and state the date.
- Different definition or scope: report both, naming the difference.
- Unit or rounding: normalise and close.
- Opinion, or studies that disagree: present both sides.
- Error: drop the weaker source only with a stated reason, never by head count.
- Slot missing: re-read the sources first.

**Temporal validity** [judgment]. Store publication date, the date the fact describes, and fetch date separately. Give each claim a shelf life: prices, office-holders and software versions 30 days; market figures 12 months; historical facts none. Past its shelf life, search once for an update, or write "as of <date>".

### When a claim fails

| Failure | Action |
|---|---|
| Citation or quote missing | Search already-fetched pages for a real passage. If none, drop. |
| `partial` | Narrow the claim to what the quote says, then re-run step 4 |
| `none` | One targeted search if importance ≥2. Otherwise drop. |
| `contradicted` | Correct from the source, and re-check every claim that depends on it |
| Arithmetic wrong | Replace with the computed value |
| `single_origin` | Keep, attribute in the sentence ("X reports...") |
| `contested` | Show both sides |
| Still failing after one repair and one search | Drop. If importance 3, list under "could not establish". |

Repair one claim record at a time and have code splice the new sentence in. Never ask a model to revise the whole report. [evidence]

### Confidence labels

Compute the label from recorded checks; do not ask the model how sure it is. [evidence that stated confidence is poor; judgment on the rules]
- **High**: support `full`, no open conflict, in date, and either ≥2 origins with independence `shown`, or the authoritative primary source for that kind of fact (a filing for its own revenue).
- **Medium**: support `full`, but one origin or independence `unproven`.
- **Low**: contested, out of date, or an inference across sources.
- No label: support is not `full`. The claim does not ship.

Show the reason with the label ("one origin: company press release"). Later, fit labels to observed accuracy.

## 2. Why

**Citations look fine and are often wrong.** Across 14 models on 130 queries, links worked over 94% of the time for most models, but frontier models' cited facts were supported only [39-77% of the time](https://arxiv.org/pdf/2605.06635) (May 2026, LLM-judged). In the same study, going from 2 to 150 tool calls cut support from 79% to 17% for GPT-5.4 and from 80% to 58% for Claude Opus 4.6. [DeepTRACE](https://arxiv.org/pdf/2509.04499) (2025 products) found unsupported statements from 12.5% (GPT-5 deep research) to 97.5% (Perplexity), though its judge correlated only 0.62 with humans. Separately, [3-13% of citation URLs](https://arxiv.org/pdf/2604.03173) had no sign of ever existing.

**A cheap judge is good enough for support, but it over-rejects.** On 624 claim-citation pairs, [eight judges were statistically indistinguishable](https://arxiv.org/pdf/2607.08700) on factual support (F1 0.65-0.75) despite a 49-fold cost range. They caught about 86-100% of planted errors but wrongly rejected 18-47% of good citations. So a failure should trigger repair, not automatic deletion. Caveat: one adversarial document.

**The hard miss is "right topic, wrong passage".** In legal citations, models caught 93-100% of wrong cases but only [37-61% of wrong page references](https://arxiv.org/pdf/2608.12571) in court opinions, accepting on topical overlap. Hence exact quotes and the slot checklist.

**Specialised checkers have plateaued.** On [LLM-AggreFact](https://llm-aggrefact.github.io/) the top entries average 79.5, and a 7B checker scores 77.4 against 77.2 for Claude 3.5 Sonnet. In summarisation and long-form QA, checkers [miss about half](https://arxiv.org/pdf/2501.14883) of the unsupported claims that closely copy source wording.

**Support is not truth.** [DeepFact](https://aclanthology.org/2026.acl-long.1586.pdf) tested checkers on deep research claims. Snippet-based checkers reached at most 58.5% accuracy; a document-reading agent reached 83.4% at $1.16 a claim, or 77.9% at $0.30 when grouped in fives. Excluding planted errors, 27% of test claims were unsupported. PhD specialists alone scored 60.8% on hidden known-answer items; auditing agents' evidence raised labels to 90.9%.

**Agents count copies as confirmation.** In a [controlled study](https://aclanthology.org/2026.emnlp-main.509.pdf), five paraphrased pages from one origin raised GPT-5.4's confidence as much as five independent-looking ones. In [200,000 news articles](https://arxiv.org/pdf/2611.09203), at least 18.9% had a near-copy at another outlet. Showing one report per chain cut false claims accepted by one judge from 57-67% to 9-34%, depending on the attack, for 2.4 points of true claims lost. Telling models "these are reprints" worked reliably only for Gemini 2.5 Pro, so cluster in code.

**Tracing to the origin pays.** A [vendor study](https://trakkr.ai/trakkr-research/zombie-stats) (Trakkr, October 2026) followed 1,285 AI-cited statistics. 40% reached a matching study, 40% could not be checked and 11% led nowhere. Of those reaching a study, 17% had changed on the way, mostly in context (measure, year, population) rather than the number.

**Most conflicts are not errors.** In Google's [CONFLICTS](https://arxiv.org/pdf/2506.08500) set of 458 queries, only 5 were misinformation; 115 were complementary answers and 62 were outdated information (curated, so not natural rates). The best model named the type correctly 65.3% of the time, which is why slots are compared in code first.

**Use code for arithmetic.** On financial statements, [nine of fourteen LLM runs](https://arxiv.org/pdf/2605.29586) flagged 95-100% of *clean* statements as wrong. A rule-based checker had no false alarms but caught only about half of the errors. Also check statistics in isolation: models [caught impossible statistics when asked directly](https://arxiv.org/pdf/2606.05403) but used them anyway when synthesising.

**Searching for the negation helps modestly.** It typically gave [2-10% relative accuracy gains](https://arxiv.org/pdf/2602.18693). Reading depth matters more. With correct pages available, one agent still published the copied false claim [76% of the time when shown five results, and never](https://aclanthology.org/2026.emnlp-main.509.pdf) when shown twelve and made to open eight. So step 8 should open at least eight pages from different clusters.

## 3. What doesn't work, or is disputed

- **Self-critique without new evidence.** It [lowered accuracy](https://arxiv.org/pdf/2310.01798) on reasoning tasks (2023 models). A [2026 study](https://arxiv.org/pdf/2606.23196) finds gains where answers can be checked against explicit constraints.
- **Multi-agent debate.** Five methods each beat plain chain-of-thought in [no more than 20% of 36 settings](https://arxiv.org/pdf/2502.08788). Mixing models helped. Skip debate; use one blind second judge, then an evidence-based adjudicator. DeepFact's agent auditors beat the agent they audited in every pairing.
- **"A different vendor makes it independent."** Frontier judges' errors correlated [0.42 across providers and 0.40 within one](https://arxiv.org/pdf/2609.22512); frontier with small open models, 0.07. That was preference judging, not citation checking, and an [earlier study](https://arxiv.org/pdf/2506.07962) did find a same-provider effect.
- **Whole-report revision.** Agents [broke 16-28% of previously covered content](https://arxiv.org/pdf/2601.13217) and citation quality fell. Edit plans and a dedicated reviser did not fix the citations.
- **Splitting into tiny atomic facts.** It [helps weak checkers and tends to hurt strong ones](https://arxiv.org/pdf/2411.02400). Keep self-contained sentences.
- **Stated confidence.** Calibration error was [23.5 for verbal confidence against 12.9](https://arxiv.org/pdf/2601.02574) for a log-probability and consistency method (SciFact, Gemini 2.5 Pro).
- **Cheap-to-dear cascades as an accuracy gain.** One study found they [mainly save money](https://arxiv.org/pdf/2609.29769): at best 2.7 points over the best single judge.

## 4. Hardest problems

1. **Hidden common origin.** The entity test caught 91% of LLM rewrites but only 17% of natural derivatives. Default to `unproven`, trace origins, and never let source count alone produce High.
2. **Coordinated sources that don't copy.** Unsolved in the work I read. Require a primary source for importance-3 claims.
3. **Judge over-rejection.** Repair before dropping, and track false rejections.
4. **Synthesis claims with no single supporting passage.** Record them as inferences with parent claim IDs. Check each parent, then ask separately whether the conclusion follows. Cap at Medium.
5. **Ground truth for tuning.** Have people audit a verdict plus its evidence, not label from scratch.

## 5. First version versus later

**First:** steps 1-4, clustering by near-duplicate text and shared citations, slot-based conflict detection, the failure table, rule-based labels, and counter-search on the top five claims. Label about 200 claims by hand to choose the judge and measure both error rates.

**Later:** entity-novelty clustering and origin tracing, the second judge, the deep check with grouped claims, shelf-life re-checks, fitted confidence.

## 6. Open questions and what I couldn't verify

- I found no study measuring this full pipeline end to end, nor one showing that per-claim repair improves final report accuracy.
- All risk weights, shelf lives and the 15-claim cap are my judgment.
- Judge error correlation has not been measured for citation support specifically, as far as I found.
- Copy detection was tested on news, not company blogs or product pages.
- Most 2026 sources are preprints. I read the relevant sections of the long papers, not every appendix.

## 7. Sources

All opened. Papers were read as extracted text; items marked * were read through a page-summarising tool.

| Title | Date |
|---|---|
| [Cited but Not Verified](https://arxiv.org/pdf/2605.06635) | May 2026 |
| [Do You Need a Frontier Model as a Citation Verifier?](https://arxiv.org/pdf/2607.08700) | Jul 2026 |
| [DeepTRACE](https://arxiv.org/pdf/2509.04499) | Sep 2025 |
| [Detecting and Correcting Reference Hallucinations](https://arxiv.org/pdf/2604.03173) | Apr 2026 |
| [DeepFact, ACL 2026](https://aclanthology.org/2026.acl-long.1586.pdf) | 2026 |
| [Is this Citation on Point?](https://arxiv.org/pdf/2608.12571) | Oct 2026 (v2) |
| [Verify with Caution](https://arxiv.org/pdf/2501.14883) | Jan 2025 |
| [LLM-AggreFact leaderboard](https://llm-aggrefact.github.io/)* | undated |
| [Evidence Laundering, EMNLP 2026](https://aclanthology.org/2026.emnlp-main.509.pdf) | Oct 2026 |
| [Copies Are Not Confirmations](https://arxiv.org/pdf/2611.09203) | Nov 2026 |
| [Zombie stats, Trakkr](https://trakkr.ai/trakkr-research/zombie-stats)* (vendor) | Oct 2026 |
| [DRAGged into CONFLICTS](https://arxiv.org/pdf/2506.08500) | Jun 2025 |
| [FinVerBench](https://arxiv.org/pdf/2605.29586) | May 2026 |
| [Trust, but Don't Verify](https://arxiv.org/pdf/2606.05403) | Jul 2026 (v2) |
| [Contradiction to Consensus](https://arxiv.org/pdf/2602.18693) | Feb 2026 |
| [LLMs Cannot Self-Correct Reasoning Yet](https://arxiv.org/pdf/2310.01798) | Oct 2023, older models |
| [When Does Intrinsic Self-Correction Help?](https://arxiv.org/pdf/2606.23196) | Jun 2026 |
| [Stop Overvaluing Multi-Agent Debate](https://arxiv.org/pdf/2502.08788) | Jun 2025 (v3) |
| [Agreement Overstates Evidence](https://arxiv.org/pdf/2609.22512) | Sep 2026 |
| [Correlated Errors in LLMs, ICML 2025](https://arxiv.org/pdf/2506.07962) | Jun 2025 |
| [Decision Models vs. LLMs as Rubric Judges](https://arxiv.org/pdf/2609.29769) | Oct 2026 (v3) |
| [Mr Dre: multi-turn report revision, ACL 2026](https://arxiv.org/pdf/2601.13217) | Nov 2026 (v2) |
| [Decomposition Dilemmas](https://arxiv.org/pdf/2411.02400) | Feb 2025 (v2) |
| [Probabilistic Certainty and Consistency](https://arxiv.org/pdf/2601.02574) | Jan 2026 |
| [NVIDIA AI-Q deep researcher docs](https://docs.nvidia.com/aiq-blueprint/2.1.0/architecture/agents/deep-researcher.html)*: a shipping example of step 1, which removes citations absent from the fetch log | v2.1.0 |
