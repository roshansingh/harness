# Citation accuracy and claim checking

> Written by a research subagent on 2026-12-30. The sources have not been rechecked.
> "Your baseline" means the harness in this repo on that date. [Back to the design](../README.md)

**Bottom line:** checking that a citation number exists misses most failures. Give the writer source passages, require quotes that cover the whole claim, then check each claim. Checkers are good filters, not ground truth.

arXiv dates are for the version I opened. Provider docs are undated and were read 2026-12-30.

## Measured error rates

| Finding | Systems | Source |
|---|---|---|
| Only 39–77% of cited claims from frontier models passed a fact check, though over 94% of links worked. | GPT-5.4 48%, Opus 4.6 54%, Opus 4.5 77%, Gemini 3.1 Pro 49% | [2605.06635](https://arxiv.org/html/2605.06635v1), 2026-05-07 |
| Conclusions materially stronger than their cited evidence. | GPT Sol 5.6 25–27%, Opus 5.5 45–54%, Gemini Deep Research 85–93% | [2610.35793](https://arxiv.org/pdf/2610.35793), 2026-10-26 |
| Unsupported statements: 12.5% to 97.5%. Citation accuracy: 31–79%. | GPT-5 Deep Research best, Perplexity worst (August 2025 products) | [DeepTRACE, ICLR 2026](https://proceedings.iclr.cc/paper_files/paper/2026/file/ad08767706825033b99122332293033d-Paper-Conference.pdf) |

These studies measure different things, so the rates aren't comparable. The first reports no human-agreement figure for its judge.

## Failure types

- **Unsupported additions:** the most common gap between a quote and its claim. Scope and strength inflation are rarer ([2609.15964](https://arxiv.org/pdf/2609.15964), 2026-11-12).
- **Inference stated as fact:** agents combine supported fragments into an unsupported conclusion (2610.35793).
- **Outdated facts:** answers citing only snippets were stale 6.4% of the time, against 1.3% when an opened page was cited (GPT-5.6 Luna plus open models; [2610.21731](https://arxiv.org/pdf/2610.21731), 2026-10-15).
- **Weak or conflicting sources:** one planted false document cut GPT-5.4 accuracy from 82% to 16% ([2607.17291](https://arxiv.org/pdf/2607.17291), 2026-10-11). This is a stress test, not a natural rate.
- **Omissions:** GPT-5.5 report writers included only 37–59% of highly relevant facts already retrieved ([2608.28643](https://arxiv.org/pdf/2608.28643), 2026-08-12).
- **Misread sources:** I found no separate rate.

## Methods

**Show the writer passages, not only notes**
- In NVIDIA AI-Q, replacing notes with source snippets raised citation precision from 87.6% to 94.1%. Recall rose from 64.5% to 69.7%, with standard errors near 4 points ([2608.24306](https://arxiv.org/html/2608.24306v1), 2026-08-25).
- Full documents plus calibration instructions cut overstated claims from 61% to 25% (Sonnet 5) and 29% to 12% (Luna). Neither change alone did nearly as much (2610.35793).

**Store exact quotes**
- Code can verify that a quote exists, but not that it is sufficient. Opus 5 attached verbatim quotes to 98% of claims, yet only 37% were fully supported by them. GPT-5.4 reached 76%.
- Asking for a quote supporting "EVERY point the claim makes" raised these to 54% and 88%.
- Much of the missing evidence was in text the model had already read (all 2609.15964; clinical questions, favorable setup).

**Write from a claim ledger**
- Extracting facts first, then drafting from them, cut unsupported claims 2.6–4.5× with GPT-5.5. It also improved recall of key facts.
- Writing-stage input tokens rose 1.2–9.5×, and readability fell.
- Absolute rates depend on the judge: baselines scored 16–27% unsupported under GPT-5.4-mini, but 45–59% under Gemini 3.5 Flash on a smaller subset (2608.28643).

**Check claims against passages**

| Test | Result |
|---|---|
| Synthetic legal claims, full text supplied | Up to 97% accuracy. Across models, 15.4% of "not found" claims were passed as supported ([2610.10971](https://arxiv.org/pdf/2610.10971), ICAIL, June 2026). |
| Real scientific citation errors, passage retrieval required | 44–58% accuracy, including GPT-5.4-mini ([2612.14537](https://arxiv.org/pdf/2612.14537), 2026-12-09). |
| Adversarial deep research citations | Judges caught about 86–100% of planted errors but wrongly rejected 18–47% of good citations. Cost varied 49× without predicting quality (GPT-5-mini to Opus 4.6; [2607.08700](https://arxiv.org/pdf/2607.08700), 2026-07-09). |
| Fresh web research per claim | 83% at $1.16 per claim, or 76% at $0.21 when batched by ten (GPT-4.1); 87% with GPT-5 ([2603.05912](https://arxiv.org/html/2603.05912v2), 2026-04-03). |

- Single-pass checking used roughly 600 input tokens per claim (2612.14537).
- Humans disagree too. Agreement on "unsupported" was only κ=0.17 in 2608.28643, but 0.85 on quote support in 2609.15964. My inference is that narrow questions with short evidence are more reliable.

**Provider citation features**
- [Claude](https://platform.claude.com/docs/en/build-with-claude/citations) guarantees valid pointers and returns the cited text, which isn't billed as output. It can't be combined with structured outputs. The page gives no support-accuracy figure.
- [OpenAI web search](https://developers.openai.com/api/docs/guides/tools-web-search) returns URL, title and location, with no source quote documented.
- [Gemini on Vertex](https://docs.cloud.google.com/vertex-ai/generative-ai/docs/reference/rest/v1/GroundingMetadata) says confidence scores are empty for 2.5 and later.

**Revise after checking**
- Open-ended "improve this" passes hurt. OpenAI's o4-mini Deep Research lost 2–10 points of citation faithfulness ([2601.13217](https://arxiv.org/pdf/2601.13217), 2026-11-02).
- Claim-by-claim checking cut adoption of planted falsehoods from 60–76% to 20–58%, but the checker can re-retrieve the same bad source ([2607.20891](https://arxiv.org/pdf/2607.20891), 2026-07-30; open models).

**Show confidence**
- Self-reported confidence is weak. Small Qwen agents were severely overconfident, though confidence stated before answering was better calibrated ([2609.00935](https://arxiv.org/pdf/2609.00935), 2026-09-01). I found no equivalent for frontier report claims.

## Not confirmed

- Any controlled test of the full pipeline below, or of check-then-patch on current frontier models.
- A natural rate for outdated or conflicting-source errors in reports.
- Most sources are preprints, and most rates rely on LLM judges.

## Recommended pipeline, by value for effort

The order is my judgment from the evidence above.

1. **Pass evidence through.** Researchers save claim, exact quote, URL, source date and surrounding text. Code confirms the quote is in the stored page. The writer sees these records.
2. **Tighten the writing rules.** Quotes must cover every part of a claim. Label inferences, keep qualifiers and match the evidence's strength.
3. **Check every cited claim.** Use a cheap model with one claim, its quote and nearby text. Return supported, partial, unsupported or contradicted. Search the full stored page before rejecting, because false rejections are common.
4. **Patch only failed sentences.** Narrow, re-cite or delete them, then recheck. Never regenerate the report.
5. **Escalate key claims.** For headline, numeric, time-sensitive or disputed claims, search for newer and contradicting primary sources.
6. **Check omissions.** Compare high-relevance evidence records with the final report.
7. **Show evidence status, not percentages:** "directly quoted", "inferred", "single source" or "sources conflict".
8. **Calibrate.** Hand-label about 100–200 of your own claims, and track false accepts and false rejects separately.

Adopt a full claim-ledger writer only if steps 1–4 fall short, given its token cost.
