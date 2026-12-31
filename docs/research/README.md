# From learning project to production: a deep research agent

What a full version of this harness would look like, where the hard parts are, and what to build
first. Written 2026-12-30, from eight research reports listed [at the end](#the-research).

**In short:** keep the four stages. Add an evidence store and claim checking in the middle, and run
the whole thing as a background job that survives crashes. The hardest part is making sure each
source really supports what the report says.

**Model:** costs and model behaviour below are for Claude Sonnet 5.6, which the harness used when this
was written. It has since moved to DeepSeek V4.1 Flash, which costs far less per run.

**Status:** this is a proposal. Nothing here is built or tested yet.

## What it looks like

```
structured request -> clarify -> plan (user approves)
                                   |
        research loop, one question at a time
        +--------------------------------------------------------+
        |  search -> fetch safely -> cheap model takes notes     |
        |    ^                              |                    |
        |    +---- what's missing? <- EVIDENCE STORE             |
        +--------------------------------------------------------+
                                   |
        write from evidence -> check each claim -> fix failures -> report

Underneath: saved progress, live updates, spending limits, tracing, evaluation
```

### The request

```ts
{
  question: "Which CRM should a 20-person agency buy?",
  context: "Moving off spreadsheets, EU customers",
  sources: { prefer: ["official docs"], block: ["reddit.com"], since: "2025-06" },
  output: { format: "comparison table", length: "short", language: "en" },
  limits: { maxCostUsd: 3, maxMinutes: 20 }
}
```

The agent only asks about what's missing. The approved questions stay fixed, while the searches
under them can change. Changing the questions goes back to the user.

### An evidence record

The research stage saves these instead of free-form notes:

```ts
{
  questionId: 2,
  claim: "The Pro plan costs €49 per user per month",
  quote: "Pro: €49 per user/month, billed annually", // must appear in the saved page
  url: "https://example.com/pricing",
  publishedAt: null, // unknown dates stay unknown
  retrievedAt: "2026-12-30",
  pageHash: "..." // points to the saved copy of the page
}
```

This example shows why a quote alone isn't enough: the quote says "billed annually" and the claim
leaves it out.

## The hardest parts, in order

The order is our judgment. Each part links to the report behind it.

### 1. Claims the source doesn't support

**Why it's hard.** In one 2026 study, [only 39-77% of cited claims](https://arxiv.org/html/2605.06635v1)
from commercial models passed a fact check, though over 94% of the links worked. An exact quote
doesn't settle it: one model attached real quotes to 98% of its claims, but
[only 37% were fully supported by them](https://arxiv.org/pdf/2609.15964). AI checkers make mistakes
too, [wrongly rejecting 18-47% of good citations](https://arxiv.org/pdf/2607.08700) in one test.

**What to do**
1. Save a claim, exact quote, and link for each finding. Code confirms the quote is in the page.
2. Require the quote to cover every part of the claim, and label the model's own reasoning as such.
3. Give the writer these records, not just notes.
4. Check each claim against its quote and the text around it.
5. Fix or delete only the sentences that fail. Asking a model to "improve" a whole report
   [made citations worse](https://arxiv.org/pdf/2601.13217) in one study.
6. For key claims, look for newer or conflicting sources.

More: [accuracy report](reports/4-accuracy.md)

### 2. Knowing whether a change helped

**Why it's hard.** Reports have no single right answer, the web changes between runs, and public
benchmarks are weak evidence: models answered
[up to 44.5% of one](https://arxiv.org/html/2605.28721) without searching. AI judges
[miss subtle errors](https://arxiv.org/html/2605.19196).

**What to do**
- Start with about 30 real questions, including past failures and some with no good answer.
- Have a person write 10-15 yes/no criteria for each.
- Run each question three times on saved copies of pages, plus a few on the live web.
- Compare with the current version, question by question.
- Have people check a sample of the judge's decisions.

At $0.23-0.45 of research per run, about 100 runs cost roughly $23-45 before grading. Thirty
questions catch big regressions, not small improvements.

More: [evaluation report](reports/5-evaluation.md)

### 3. Untrusted web pages

**Why it's hard.** Telling the model to ignore instructions in pages isn't a security boundary. In
Anthropic's own tests, [18.8% of new browser attacks](https://www.anthropic.com/document/claude-opus-5-6-sonnet-5-6-system-card)
worked on Sonnet 5.6 in the setup closest to ours. In 2025, a hidden instruction in an email made
ChatGPT's deep research [send Gmail data to an attacker](https://www.radware.com/blog/threat-intelligence/shadowleak/).

**What to do**
- Limit in code what a tricked agent can do: read-only tools, and only URLs that came from the user
  or from search results.
- Block internal addresses, check every redirect, and run the fetcher with no access to keys.
- Never allow open web access once private data is in the conversation.
- Show reports without remote images or raw HTML.

False information is a separate problem that these controls don't solve. Require independent sources
for key claims, and count copies of the same article as one source.

More: [security and legal report](reports/8-security-and-legal.md)

### 4. Finding and reading good sources

**Why it's hard.** PDFs, JavaScript pages, blocked sites, copied articles, and AI-written content.

**What to do**
- Use a proper text extractor, with a paid service for JavaScript pages and PDFs.
- Save the full text and pick relevant passages, instead of cutting at 20,000 characters.
- Follow `robots.txt`. If a site blocks us, find another source; don't work around it.
- Compare search providers on our own questions. Brave did worse than Parallel and Exa in two
  comparisons, but neither was fully independent and neither let the agent open pages.

More: [search and reading report](reports/3-search-and-reading.md)

### 5. Cost and history growth

**Why it's hard.** Every page stays in the history and is resent on each turn.

| Design, for 100 sources | Estimated cost |
|---|---|
| Today's design: one growing history | $4.34 |
| Haiku takes notes on each page, sub-agents see only the notes | $1.37 |
| The same, with Sonnet taking the notes | $3.67 |
| Sub-agents that read whole pages, no notes | $3.19 |

These are calculations, not test results, and leave out search fees. At 300 sources, today's design
wouldn't fit in the model's context window.

**What to do**
- Take notes **before** a page enters the history. Don't shorten old pages later: that breaks
  caching, and Sonnet 5.6 [can reject the request](https://platform.claude.com/docs/en/build-with-claude/preserved-thinking/prefix-checks).
- Keep the full page saved so the agent can go back to it.
- Set cost, time, and source limits in code, and stop when new searches add nothing.

We found no tests of Haiku 5.5 on this kind of note-taking, so compare it with Sonnet first.

More: [context and cost report](reports/7-context-and-cost.md)

### 6. Long runs that survive crashes

**Why it's hard.** A crash or a new release can lose a run, or pay for the same call twice.

**What to do**
- Save every model call, search, and fetch as its own step.
- Use an existing tool. The research favoured [DBOS](https://docs.dbos.dev/architecture), a
  TypeScript library on Postgres, with Inngest as the alternative if we don't want to run workers.
- Let runs in progress finish on the version they started with.
- Test it by killing workers mid-run and counting repeated paid calls.

This is mostly solved engineering, so it ranks last.

More: [infrastructure report](reports/6-infrastructure.md)

## One agent or many?

**Start with one.** The evidence conflicts:

- Anthropic reported [a 90% gain](https://www.anthropic.com/engineering/multi-agent-research-system)
  from multiple agents in 2025, but didn't say both sides had the same budget.
- [A December 2026 study](https://arxiv.org/abs/2612.28759) gave both sides the same budget. It found
  no significant gain on Sonnet 5, at 1.2-1.6 times the cost, though the slowest runs finished sooner.

The December study is a new preprint on short-answer and table tasks, not long reports. Add 2-4
parallel agents only if our own tests show a benefit, or if speed matters more than cost. The $1.37
estimate above assumes sub-agents, but most of the saving comes from taking notes.

More: [agent architecture report](reports/2-agent-architecture.md)

## Build order

| Phase | Build | Why now |
|---|---|---|
| 1 | Evidence store, claim checks, a small test set | Biggest quality gain, and lets us measure the rest |
| 2 | Better page reading, notes from a cheap model | Fixes known gaps and cuts cost |
| 3 | Database, background jobs, live progress, cancel | Makes it a product |
| 4 | Safe fetching, user separation, spending caps, legal review | **Required before anyone else uses it** |
| 5 | Private files, parallel agents | Highest risk, or unproven benefit |

Phase 1 fits the current command-line version and needs no new infrastructure.

What happens to today's code:

| File | Change |
|---|---|
| `clarify.ts`, `plan.ts` | Mostly carry over; accept the structured request |
| `agent.ts` | Same loop, but saves evidence records and has more limits |
| `report.ts` | Writes from evidence, then checks and fixes claims |
| `tools.ts` | Safe fetching, better extraction, notes for each page |

## Open questions

- **Who is it for?** This decides which 30 questions belong in the test set.
- **Can we use Brave for testing?** [Its terms](https://api-dashboard.search.brave.com/documentation/resources/terms-of-service)
  reportedly allow only temporary storage of results, and forbid using them to evaluate AI. Get
  permission, or use another provider for the test set.
- **Does OpenRouter pass through Anthropic's own history-management features?** Not confirmed.
- **Legal review before launch:** copyright, website terms, reports about named people, and medical,
  legal, or financial advice.

## How far to trust this

- The full design is untested. Each part has some evidence, but we found no test of them together.
- Many figures come from vendors testing their own products, or from new preprints.
- The subagents opened the pages they cite, but nobody has rechecked them. Check a figure at its
  source before relying on it.
- Prices, models, and laws are as of 2026-12-30 and will go out of date.

## The research

1. [Existing products](reports/1-existing-products.md): ChatGPT, Gemini, Perplexity, Claude
2. [Agent architecture](reports/2-agent-architecture.md): one agent or several
3. [Search and page reading](reports/3-search-and-reading.md): providers, extraction, legal limits
4. [Accuracy](reports/4-accuracy.md): error rates and claim checking
5. [Evaluation](reports/5-evaluation.md): benchmarks, AI judges, a first test set
6. [Infrastructure](reports/6-infrastructure.md): crash-safe jobs, streaming, tracing
7. [Context and cost](reports/7-context-and-cost.md): history growth, cheaper models, budgets
8. [Security and legal](reports/8-security-and-legal.md): malicious pages, data leaks, copyright
