# 8. Report writing

## 1. Recommendation

**Decide the claims first, have one writer turn them into prose section by section, let code own every citation, number and chart, and after drafting allow only checked patches.**

### Pipeline

1. **Freeze a snapshot** of validated evidence. The writer has no search tools; a gap becomes a research request, then a new snapshot. [evidence]
2. **Evolve the outline during research.** Start with sub-questions. After each research round, update headings and attach evidence IDs. Freeze it before writing. [evidence]
3. **Build the claim ledger.** The model reasons freely over compact evidence cards, then a second call emits JSON. [evidence for think-then-format; judgment for the ledger]
4. **Check the claims before any prose exists.** Code checks IDs, dates and units; the validator (topic 5) checks that each claim follows from its evidence. Failed claims are narrowed, marked as inference, or dropped. [judgment]
5. **Plan the report.** Assign each claim one owning section. Other sections may refer to it but not restate it. [evidence]
6. **Write with one writer, in order.** Each section call gets the brief, the whole ledger in one-line form, the sections already written, and full quotes only for its own claims. Use a single call if the report is under about 800 words and its evidence under about 20k tokens. [evidence for sectioning; thresholds are judgment]
7. **Write the opening answer last**, from verified claims, with the body locked. Display it first. [judgment]
8. **Check, patch, render.** At most two patch rounds. [evidence for patching; the limit is judgment]

### Data shapes

```ts
type Claim = {
  id: string; section: string; text: string;
  kind: "sourced" | "computed" | "inference";
  support: string[]; against: string[];   // evidence IDs
  premises: string[];                     // claim IDs, for inference
  calcId?: string;                        // stored calculation
  certainty: "high" | "moderate" | "low" | "very_low";
  certaintyWhy: string; wouldChange?: string;
  conflict?: { type: "outdated" | "scope" | "method" | "opinion" | "likely_error";
               explanation: string; resolution: string };
};
type Sentence = {
  id: string; text: string;               // may contain {{fact:F12}}
  role: "claim" | "inference" | "transition" | "gap";
  claimIds: string[]; evidenceIds: string[];
};
type Draft = { snapshotId: string; version: number;
  sections: { id: string; heading: string;
    blocks: ({ type: "para"; sentences: Sentence[] }
           | { type: "table" | "chart"; datasetId: string; spec: object; claimIds: string[] })[] }[] };
type Patch = { op: "replace" | "insert_after" | "delete";
  sentenceId: string; baseVersion: number; sentence?: Sentence; reason: string };
```

### Citations

The writer outputs evidence IDs, never URLs, titles or reference numbers. Restrict IDs to those supplied for the section, by schema enum where available and always by a code check. Code builds the links and references. [evidence]

This makes **invented sources** impossible. It does not stop a **real source being cited for something it doesn't say**; the entailment check covers that, and it will miss some cases.

Cite during writing, then audit afterwards. The auditor may remove a citation or flag a sentence. It may not search for a source that fits an unsupported sentence. [judgment]

### Prompt outlines

- **Claims:** "Answer the question in one sentence. List the findings that answer depends on. For each: supporting IDs, opposing IDs, certainty and why. Where sources disagree, classify the disagreement and explain it before choosing. Mark anything no source states as inference and list its premises. List what we couldn't establish."
- **Section:** "Make these claims, in an order that builds the argument. Open with the section's conclusion. Compare sources; don't summarize them one by one. Use only the supplied IDs. Write figures as fact tokens. Add no new facts. Keep the certainty wording. Limit: N words."
- **Patch:** "Here are failed checks with sentence IDs. Return patches for those sentences only."

### Certainty and inference

Fix the wording in code-checked templates: high = plain statement; moderate = "probably"; low = "may"; very low = "the evidence is very uncertain". [evidence] Give the reason in words ("two small vendor studies"). Use percentages only for real forecasts or published estimates, with the range in the text. Don't show model confidence scores. Introduce inferences visibly: "Our reading:" or "This suggests". [judgment]

### Shape and length

Order: answer, reasons, what could change it, detail, gaps, method. Default budgets, all [judgment]:

| Question | Form | Words |
|---|---|---|
| Lookup | Answer plus evidence | 100-250 |
| Choice | Recommendation, comparison table, when to choose otherwise | 500-900 |
| Does X work? | Verdict, strength of evidence, disagreement | 600-1,000 |
| Landscape | Main patterns, table, notable exceptions | 1,000-1,800 |

Reader settings change vocabulary, background and length. They never change claims or certainty.

### Tables and charts

The model chooses a dataset ID and a chart spec; code fills in values from stored facts. Every cell keeps its evidence ID. Missing values show "not found". Reject mixed units, dates or definitions unless labelled. Build charts before the text that discusses them. [evidence for the ordering; judgment for the rest]

### Final checks

Block release on: unknown IDs, uncited claim sentences, digits that don't come from a fact token or quote, failed entailment, certainty stronger than the ledger, a conflict omitted from the text, or an opening answer absent from the body. Warn on length, repetition and single-source sections. After two failed rounds, delete the sentence or state the gap.

Accept a patch only if its target check now passes and no other check gets worse. Everything else stays byte-identical.

### Inspection, follow-ups and updates

Clicking a sentence opens a side panel with the exact quote in context, source, date, rating, opposing evidence, and premises or calculation.

- **Follow-up:** answer from the ledger first; research only if it lacks the answer. Don't edit the report unless asked.
- **Update:** new evidence → affected claims → affected sentences → patches. Recheck the opening answer and every inference built on a changed claim. Save a version with a "what changed" note.

### Worked example (real records from this research)

| ID | Source | Stored content |
|---|---|---|
| E1 | LangChain, Jul 2025 | "the reports were disjoint because the section-writing agents were not well coordinated" |
| E2 | FS-Researcher, 2026 | One-shot instead of section-wise writing: RACE 52.76 → 47.63 |
| E3 | Plan-Fanout-Patch, Dec 2026 | Sequential 37.0; parallel 35.0; parallel plus patches 36.8 |

Claims: **C1** sourced, E1+E3, moderate. **C2** sourced, E2, moderate. **C3** inference from C1+C2, low; conflict type `method`.

> Uncoordinated parallel writing probably hurts coherence: one team abandoned it because its reports were "disjoint" [E1], and a controlled test lost 2.0 points [E3]. That doesn't make one long call best. In another system, one-shot writing scored 5.13 points below section-by-section writing [E2]. Our reading: what matters is that each section sees the plan and the earlier text, not the number of calls. No study we read tests that directly.

The 2.0 and 5.13 are stored calculations. The two scores come from different systems, so they are never compared with each other.

## 2. Why

**Separate research from writing.** In [FS-Researcher](https://arxiv.org/pdf/2602.01566) (GPT-5, DeepResearch Bench), merging them cut the overall score from 52.76 to 42.41, the largest drop of three ablations.

**Evolve the outline.** In [WebWeaver](https://arxiv.org/pdf/2509.13312), going from one to three outline rounds raised comprehensiveness from 48.85 to 50.82 and support from 95.91 to 98.33. Useful, but modest.

**Retrieve by ID per section.** In the same paper, giving each section only the evidence its outline cites, rather than the whole memory bank, raised citation accuracy from 86.73 to 93.37 and insight from 42.72 to 50.02.

**One writer is the safe default, but parallel can work.** [LangChain](https://www.langchain.com/blog/open-deep-research) dropped parallel sections as disjoint (an engineering account, no numbers). [Plan-Fanout-Patch](https://arxiv.org/pdf/2612.09298) (Qwen3-32B) gave each source one owner and added insert-only repairs. It finished 0.2 points behind the sequential writer (95% CI -0.6 to 0.2) at 82% of its task latency. Ownership cut duplication from 11.8% to 2.1%. It falls back to sequential writing when a section must transform sources rather than transcribe them, which is exactly what synthesis is.

**Claims first helps, at a cost.** In a [crisis-report shared task](https://aclanthology.org/2026.lt4cpr-1.13.pdf), extracting claims, grouping them and then assembling the report scored 0.5308 against 0.4198 for direct generation. LLM calls rose from 8 to 138. Those are templated tweet reports, so transfer is uncertain.

**Think before formatting.** [The Format Tax](https://arxiv.org/pdf/2604.03616) found format instructions hurt reasoning and writing on open-weight models, with little or no cost on most recent closed ones. Separating the two steps recovers most of the loss.

**Code should own references.** A [Xiaohongshu system](https://arxiv.org/pdf/2610.11566) has writers copy evidence tokens, and a tool assembles numbering and references; agents may not edit the assembled file. Anthropic's [citations API](https://platform.claude.com/docs/en/build-with-claude/citations) also guarantees valid pointers, but can't be combined with structured outputs, so it conflicts with this draft format.

**Valid links prove little.** Across 14 models, [PwC researchers](https://arxiv.org/pdf/2605.06635) found frontier models kept link validity above 94% while only 39-77% of citations passed a fact check.

**Free revision is dangerous.** [Mr Dre](https://arxiv.org/pdf/2601.13217) found agents made over 90% of requested edits but broke 16-28% of previously covered content. For OpenAI's agent, a dedicated reviser raised coverage by 5.1 points while citation faithfulness fell 30.4.

**Patches keep edits local.** In a [survey-updating study](https://arxiv.org/pdf/2602.04071), routed updates changed 226 tokens on average and none outside the target. One-call rewriting changed 6,110, with 563 outside. The Xiaohongshu system reports up to 33% fewer tokens and 61% fewer searches than starting over.

**Name the conflict type.** [Google's CONFLICTS study](https://arxiv.org/pdf/2506.08500) found that classifying the conflict before answering improved appropriate handling by 9 points on average. Knowing the true type did much better still, so classification is the weak step.

**Uncertainty wording.** In a [924-person experiment](https://pmc.ncbi.nlm.nih.gov/articles/PMC6469752/), putting ranges beside probability words put 82% of best estimates within the guideline, against 59% with no guidance. Tooltips and linked tables barely helped. The certainty wording follows [GRADE, as published by the CDC](https://www.cdc.gov/acip-grade-handbook/hcp/chapter-11-communicating-findings-from-the-grade-certainty-assessment/index.html).

**Exact quotes speed checking.** [Attribute First](https://arxiv.org/pdf/2403.17104) (2024) roughly halved human verification time compared with document-level citations.

**Charts before text.** [EvidFuse](https://arxiv.org/pdf/2601.05487) found that adding charts after the text worsened chart-text consistency.

## 3. What doesn't work, or is disputed

- **Citing during or after writing.** A [2025 comparison](https://arxiv.org/pdf/2509.21557) favours attaching afterwards: 78% against 69% answer correctness in human evaluation. But it mostly used Llama-3.1-8B, and citing during writing was more precise on claim verification (94% against 75%). Anthropic [also attaches citations afterwards](https://www.anthropic.com/engineering/multi-agent-research-system). I still prefer carrying IDs forward, because here the evidence is known before the sentence is written.
- **One-shot versus sections.** LangChain and FS-Researcher disagree; see the example.
- **Refinement isn't free.** In the crisis-report system, refinement raised automatic support from 0.7925 to 0.8566, but a model-based audit judged 7 of 50 edits harmful. It also found unsupported content in 9 of 45 statements the automatic checker had passed.
- **Confidence labels are weak.** In a [5,151-person experiment](https://arxiv.org/pdf/2610.32883), indicators had small effects, and interviewees disagreed about what "confidence" meant. In [another study](https://arxiv.org/pdf/2605.28571) (N=192), step-level uncertainty reduced outside checking. Label main findings only.
- **Length scores mislead.** LLM judges are [swayed by verbosity](https://arxiv.org/pdf/2602.18446). Most gains above are LLM-judged, so treat small differences cautiously.

## 4. Hardest problems

| Problem | Response |
|---|---|
| Real source, wrong claim | Check claims before prose and sentences after; show the quote; sample for human audit |
| Stacked summaries | Organize by claim, never by source; require comparison and conflict fields |
| Inference sounding like fact | Separate role, listed premises, visible wording |
| Synthesis lost by splitting work | Every section sees the full ledger and earlier text |
| Errors in the ledger spread everywhere | Put the strongest model and most checking there |
| Strict checks making dull or timid prose | Allow uncited transitions and labelled inference |

## 5. First version versus later

**First:** claim ledger, one sequential writer, evidence IDs, code-built references, fact tokens, tables, sentence patches, blocking checks, quote panel.

**Later:** charts, parallel sections for independent profiles (one owner per source, insert-only repair), automatic updates, reader profiles, a trained support checker.

## 6. Open questions and limits

- I found no direct test of a claim ledger against direct drafting for general web research. Run this first.
- I found no reader study establishing ideal report length or proving answer-first order for these reports.
- Nobody I read measured whether fact tokens hurt prose quality.
- Sentence patches with regression checks are my extrapolation; Mr Dre tested prompts and a reviser, not enforced patches.
- I read relevant sections, not every paper in full. Several are preprints, and system papers evaluate their own systems.
- The full text of US intelligence standard ICD 203 was inaccessible; I saw only an official summary.

## 7. Sources

All opened 2027-01-01.

| Title | Date |
|---|---|
| [FS-Researcher](https://arxiv.org/pdf/2602.01566) | 2026 (Apr version) |
| [WebWeaver](https://arxiv.org/pdf/2509.13312) | Oct 2025 version |
| [Once Generated, Many Times Served (Plan-Fanout-Patch)](https://arxiv.org/pdf/2612.09298) | Dec 2026 |
| [Open Deep Research, LangChain](https://www.langchain.com/blog/open-deep-research) | Jul 2025 |
| [Multi-agent research system, Anthropic](https://www.anthropic.com/engineering/multi-agent-research-system) | Jun 2025 |
| [Citations, Claude docs](https://platform.claude.com/docs/en/build-with-claude/citations) | undated |
| [Structured Drafting and Evidence-Grounded Refinement](https://aclanthology.org/2026.lt4cpr-1.13.pdf) | Nov 2026 |
| [The Format Tax](https://arxiv.org/pdf/2604.03616) | 2026 |
| [Incremental Open-Ended Deep Research](https://arxiv.org/pdf/2610.11566) | Sep 2026 |
| [Dynamic Survey Framework](https://arxiv.org/pdf/2602.04071) | 2026 |
| [Cited but Not Verified](https://arxiv.org/pdf/2605.06635) | May 2026 |
| [Beyond Single-shot Writing (Mr Dre)](https://arxiv.org/pdf/2601.13217) | 2026 |
| [Generation-Time vs. Post-hoc Citation](https://arxiv.org/pdf/2509.21557) | Dec 2025 version |
| [Attribute First, then Generate](https://arxiv.org/pdf/2403.17104) | 2024, older |
| [DRAGged into CONFLICTS](https://arxiv.org/pdf/2506.08500) | 2025 |
| [Verbal probabilities, PLoS One](https://pmc.ncbi.nlm.nih.gov/articles/PMC6469752/) | Apr 2019, older |
| [ACIP GRADE Handbook, ch. 11](https://www.cdc.gov/acip-grade-handbook/hcp/chapter-11-communicating-findings-from-the-grade-certainty-assessment/index.html) | Apr 2024 |
| [When Should I Trust This?](https://arxiv.org/pdf/2610.32883) | 2026 |
| [Not All Uncertainty Is Equal](https://arxiv.org/pdf/2605.28571) | May 2026 |
| [EvidFuse](https://arxiv.org/pdf/2601.05487) | 2026 |
| [ReportLogic](https://arxiv.org/pdf/2602.18446) | 2026 |
| [ODNI objectivity page](https://archive.dni.gov/index.php/how-we-work/objectivity) | undated |
