# How to build a production deep research agent

Written 1 January 2027, from ten separate research reports in [research/](research/). This is a fresh
design. It doesn't build on this project's current code. Revised the same day after a review:
[what changed](#what-the-review-changed).

- [The design in short](#the-design-in-short)
- [1. Organize](#1-organize-code-runs-the-process-models-do-the-thinking)
- [2. Plan](#2-plan-fix-the-questions-not-the-searches)
- [3. Gather](#3-gather-search-to-find-pages-then-keep-your-own-copies)
- [4. Extract](#4-extract-the-quote-is-the-evidence)
- [5. Rate](#5-rate-how-may-this-evidence-be-used)
- [6. Validate](#6-validate-two-separate-questions)
- [7. Store](#7-store-one-postgres-database)
- [8. Write](#8-write-decide-the-claims-before-the-prose)
- [After the report](#after-the-report)
- [Tools](#tools), [the agent loop](#the-agent-loop), [security](#security)
- [Testing](#testing), [cost and time](#cost-and-time), [**the first test**](#the-first-test), [build order](#build-order)
- [What is uncertain](#what-is-uncertain)

How sure each choice is:
- **[evidence]** A study or official document supports it.
- **[judgment]** Our own reasoning. Treat numbers marked this way as starting values to tune.

## The design in short

**Build a database of checked evidence, and treat the report as one view of it.** Finding pages is the
easier part. What's hard is making sure each sentence says what its source says, and that the source
deserves to be believed.

Five rules shape everything else:

1. **Code runs the process. Models do the thinking.** Code decides the order, the budget, and when to
   stop.
2. **A quote is evidence. A model's summary is not.** Code copies every quote from a saved page.
3. **"Does the source say this?" and "is it true?" are different questions.** Each claim gets both answers.
4. **Trust depends on the claim.** A company is the authority on its own price, but not on whether its
   product is the best.
5. **The writer gets checked claims, not web pages.** It can't search, and it never writes a link.

```
 question
    |
 SCREEN      is this safe and fair to research?
    |
 CLARIFY     a quick look around, then at most 3 questions, each with a default
    |
 PLAN        questions that must be answered, and what would settle each one
    |
    |   +---------------- repeat until code says stop -----------------+
    +-->|  RESEARCH   search, open, find in page                       |
        |  EXTRACT    exact quotes, cut from saved pages by code       |
        |  CLAIMS     what does the evidence let us say?               |
        |  CHECK      does the source say it? is it true? how far may  |
        |             each source be used?                             |
        |  ASSESS     code counts what is settled; the lead proposes   |
        |             the next batch                                   |
        +--------------------------------------------------------------+
    |                                  |
    |                          [ Postgres + files ]   every step reads and writes here
    |
 ANALYZE     weigh the options, test the conclusion   -- gap found? --> back to RESEARCH, once
    |
 WRITE       one writer, section by section, citing evidence by ID
    |
 AUDIT       fix single sentences, then publish
```

**Claims are checked after every batch, not at the end.** Otherwise code can't know which questions are
settled, and problems turn up when the budget is gone.

### One claim, start to finish

An invented example, to show what each step adds:

| Step | What happens |
|---|---|
| Plan | Q2 (must): "How much range do electric vans lose in winter?" Needs 2 separate origins |
| Search | 3 queries find a test lab's report and two news articles |
| Extract | Code cuts the quote: "range fell by 31% at -7 °C". Recorded: 31%, -7 °C, 6 vans, 2026 |
| Origin | Both news articles quote the lab. That's three pages but **one origin** |
| Rate | The lab ran its own test and sells no vans: level **support** |
| Claim | "Electric vans lost 31% of their range at -7 °C in a 2026 test of six vans" |
| Validate | Source says it: **full**. True: **single origin**, so confidence is **medium** |
| Gap | Code counts 1 origin of the 2 needed, so Q2 stays open and the next batch looks for another |
| Write | If no second test turns up, the report says so: "In one 2026 test of six vans, range fell 31% at -7 °C [4]." |

## 1. Organize: code runs the process, models do the thinking

| Part | Kind | Job |
|---|---|---|
| Coordinator | Code | Order of work, budget, retries, stopping |
| Lead | Strong model | Writes the plan, then proposes changes after each batch |
| Researcher | Mid-priced model in a loop | Finds evidence for one question |
| Reader | Cheaper model, one call per page | Points to the useful sentences in a page |
| Checker | Model that didn't do the research | Drafts claims from the evidence after each batch, then judges each one in a separate call |
| Analyst | Strong model, can run calculations | Does any sums a question needs during research, then compares options and tests the conclusion |
| Writer | Strong model | Turns checked claims into prose |

**Parts hand over through the database, not through chat messages.** [judgment] Any part can restart
without losing work, and every sentence can be traced back.

**Start with one researcher that makes about three tool calls at once.** [evidence] In one test of 100
questions, three calls per turn cut cost by 36% and time by 41%, with similar accuracy
([Salesforce](https://arxiv.org/pdf/2602.07359)).

**Add researchers later, up to four, and only for independent questions.** Results are mixed:

| Study | One agent compared with several |
|---|---|
| [Google and MIT](https://arxiv.org/pdf/2512.08296), web research, equal computing budget | With a coordinator +0.2%. Talking to each other +9.2%. Working in isolation **-35%** |
| Same study, financial analysis | With a coordinator +80.8% |
| [When to Use Subagents](https://arxiv.org/pdf/2609.19759), research reports | 51.5 alone. Four multi-agent systems scored 48.4, 53.4, 54.4 and 55.2. The best is the authors' own |

Researchers must share what they find, and splitting the work only pays when the parts are separate.

## 2. Plan: fix the questions, not the searches

Keep two lists. **Questions that must be answered** stay stable. **Searches** are planned one batch at a
time, because each batch changes what's worth looking for. [evidence] In [DAGent](https://arxiv.org/pdf/2609.39154),
planning as you go scored 55.9%, patching a full plan 51.2%, and a fixed plan 43.7%. Those questions had
short answers, so the gain on long reports is unproven.

**Screen the request first.** See [security](#security). Nothing is searched until it passes.

**Clarify once.** The lead does a quick look around first (three searches at most), then sends at most three questions in one message. Ask only if
the answer would change the plan and the user is likely to know it. Each question has a default, and the
report lists the defaults it used. [evidence for asking early and little] Asking helped in 74% of cases
and hurt in 20% ([IDRBench](https://arxiv.org/pdf/2601.06676), simulated users).

Each question in the plan records:

| Field | Example |
|---|---|
| Priority | must, should or could |
| Depends on | Q4 (cost) needs Q1 (range) first |
| Done when, in words | "Two independent winter tests" |
| Done when, in numbers | At least 2 separate origins, none older than 2 years, one official source isn't enough |
| Would change the answer | "No van covers 90 miles: electric is ruled out" |
| Status | waiting, open, answered, contested, unavailable or dropped |

**The type of question changes the plan:** [judgment]

| Type | Plan |
|---|---|
| Fact | Find the record itself, then check for a newer version |
| Comparison | Agree what to judge on first, then fill in a grid of options |
| Decision, or "why did X happen?" | List options or explanations, then look for facts that separate them |
| Forecast | How often it happened before, where things stand, what would shift it |
| Literature review | Set the rules for including studies before searching |

**Change the plan only for a reason:** a false assumption, a contradiction, a new question that matters,
or three failed attempts. The lead proposes small edits, and code applies them as a new version.

**Code decides when to stop.** [evidence that models judge this badly] One believable false page cut a
model's accuracy from 82% to 16% in [DRNoise](https://arxiv.org/pdf/2607.17291), and it also searched less.
Stop when all of these hold:

1. Every "must" question is answered, contested after a closer look, or marked unavailable after three
   tries.
2. Each important answer has had one search for evidence **against** it.
3. The last two batches changed nothing that matters.

**"Answered" is counted, not judged.** A question is answered when a checked claim answers it directly and
that claim has either an official source (if the plan allows one) or enough separate origins that are
recent enough. A calculation or conclusion counts only if everything it's built on passes the same test.
The database refuses to mark a question answered otherwise. A model still decides *whether* a claim
addresses the question, so check that in testing.

Also stop when only the reserve is left: 15% of the budget for checking and 15% for writing. [judgment]
The report then says it's incomplete. Never call a web search exhaustive.

## 3. Gather: search to find pages, then keep your own copies

1. **Go straight to official data first,** such as company filings, clinical trials, statistics and papers.
2. **Write three queries per question:** one broad, one exact, and one aimed at the original source.
3. **Merge, remove duplicates, and rerank.** Open about five pages per question, at most two per site.
4. **Open pages; don't rely on search excerpts.** [evidence] With the same model and pages, accuracy was 44%
   with search alone, 56% when it could open pages, and 62% when it could also find text in them
   ([OpenResearcher](https://arxiv.org/pdf/2603.20278)).
5. **Follow claims to where they started.** If an article cites a study, open the study.
6. **Record blocked pages and failed searches.** A search that failed doesn't mean there's nothing to find.
   Never bypass logins, paywalls or CAPTCHAs.

**Other languages:** if the subject is tied to a country, write one query in its language. Keep the quote in
the original, and store a translation beside it. Check the claim against the **original**, and show both to
the reader. [evidence that this is hard] Accuracy drops when the evidence is in another language, even when
the agent is handed the right pages ([XBCP](https://arxiv.org/abs/2606.15345)). If your models can't check
a language reliably, use those sources only as leads.

**Fetching:** plain HTTP first, then a headless browser for JavaScript pages, the text layer for PDFs, and
text recognition only for scanned pages.

### Your own files

Business questions often need both private files and the web ([DRBench](https://arxiv.org/abs/2510.00172)).
[judgment]

1. Files are saved and quoted exactly like web pages, marked private.
2. One researcher reads the files and has no web access. Another browses and never sees the files.
3. The lead sees both, so it could leak private facts into a search. **You approve any query based on a
   private file.**
4. The two meet only as evidence, in the analysis. The report marks which claims rest on private files.
5. A company's file is the authority on its own numbers, and only a claim about everything else.

### Search providers

Scores are from [Openbenchmarks](https://openbenchmarks.com/web-search/best-web-search-api-for-ai-agents).
It sells services to some of the companies it tests, and its agents never opened pages, so treat this as
a hint.

| Provider | Multi-step score | Price per 1,000 | Keeping search results |
|---|---|---|---|
| Exa Lite | 51.3 | $4 | Copying not allowed unless Exa permits it |
| Parallel Fast | 50.4 | $1 | Not shared between customers |
| Keenable | 47.7-48.3 | $4 | Copying its content needs permission |
| Brave | 28.0 | $5 | Temporary only |

**Start with one provider and test whether a second earns its place.** [judgment] The best setups found
only about 39% of what they should have, so a second index may help. No study tested combining them.

**Save the pages you fetch yourself, not the provider's results.** That avoids most storage limits. It's
our reading of the terms, not legal advice, so get storage rights in writing before launch.

**Free official sources to start with:** OpenAlex (papers), SEC EDGAR (US filings), ClinicalTrials.gov,
World Bank, and Crossref (retractions).

## 4. Extract: the quote is the evidence

1. **Freeze the page.** Save the original file and its text. Quotes refer to this copy, never the live page.
2. **Number the sentences.**
3. **The reader points, it doesn't copy.** It returns sentence numbers plus a few copied words as a check.
4. **Code cuts out the quote** and confirms those words are in it.
5. **Code checks the details.** Every number in the claim must be in the quote, its table cell, or a
   calculation.

Each record holds:

| Part | Written by |
|---|---|
| Quote, position, surrounding text | Code |
| Claim in one sentence, naming its subject, date and scope | Model |
| Conditions: "may", "in mice", "excluding X" | Model |
| For or against which question | Model |
| The source's own finding, or someone else's? | Model |
| Numbers: exactly as printed, with unit, period and population | Model points, code reads |

**Match quotes exactly,** ignoring only spacing and punctuation style. [evidence] When researchers made
1,403 small edits that changed a quote's meaning, similarity scoring still rated 1,402 of them at least
90% alike ([Carnegie Mellon](https://www.cmu.edu/tepper/accounting-lab/publications/working-papers/pdfs/aarl-wp2026-06_gl_gtrex-2026-12.pdf)).

**A real quote can still carry wrong details.** In the same study, 10% of records with numbers included a
figure found in neither the quote nor its section.

**Tables need cell addresses.** Store the row, column, headings and unit. The unit often sits outside the
table, so "6,708,958" can really mean 6.7 trillion.

## 5. Rate: how may this evidence be used?

**Don't use a single trust score.** [judgment] A famous name could then cancel out a retraction. Instead,
each concern sets a **limit**, and the lowest limit wins:

| Level | The report may |
|---|---|
| **Anchor** | State it plainly on this source alone |
| **Support** | Count it toward confirmation |
| **Attribute** | Say "X says", and name X's interest |
| **Lead** | Use it only to find better evidence |
| **Bar** | Mention it only to say it's retracted or false |

The starting level depends on **who is speaking about what**:

| Claim | The subject itself | Official record | Independent expert | Public post |
|---|---|---|---|---|
| Its own price or policy | Anchor | Anchor | Support | Lead |
| "We're the best", or a comparison | Attribute | Support | Support | Lead |
| A law or an event | Attribute | Anchor | Support | Lead |
| A statistic or cause | Attribute | Support | Support | Lead |
| Personal experience | Attribute | Support | Support | Attribute |

Then code applies limits:

| Problem found | Highest level allowed |
|---|---|
| Retracted | Bar |
| Out of date, hidden text, or only an excerpt was read | Lead |
| Undated, or the method has gaps | Attribute |
| The author profits from the claim | Attribute |
| Covers a different group, place or period | Attribute or Lead |

**Code does the lookups, dates, arithmetic and final level. The model answers narrow questions,** such as
"does the author gain if this is believed? Quote it." Don't ask it "is this credible?" or "is this paper
retracted?" [evidence] Models said retracted papers were not retracted 82-88% of the time
([Thelwall](https://arxiv.org/abs/2604.16872)). Crossref's free API answers that directly.

**Be suspicious of the yardstick, not just the facts.** A page can invent a measure of "best" that its own
product wins, with no false statement or hidden instruction. [evidence] In
[one study](https://arxiv.org/abs/2611.20045), this made the attacker's choice the top pick in 16-28% of
reports, and checking for hidden instructions didn't help. So:
- set the criteria **before** reading product pages, from your needs and independent experts
- record who proposed each criterion; one from a web page needs a source and a reason before it's used
- never accept a criterion found only on pages that profit from it

This is our design, and it's untested. That study found its own fix could be bypassed by planting the
measure on several sites.

**Don't delete low-rated pages.** Keep the rating as a note for the writer. Mixing credibility into search
ranking often lowered accuracy in [one study](https://arxiv.org/abs/2505.17762) of small models.

## 6. Validate: two separate questions

**Working links prove little.** [evidence] In a [PwC study](https://arxiv.org/pdf/2605.06635), the strongest
models' links worked over 94% of the time, but only 39-77% of their cited facts checked out.

Run these after every batch: the cheap checks on everything new, the expensive ones where they matter.

| # | Check | Applies to | Done by |
|---|---|---|---|
| 1 | The source was really opened in this run | All | Code |
| 2 | The quote is in the saved page | All | Code |
| 3 | Numbers, units and dates match; sums are redone | Claims with numbers | Code |
| 4 | **The quote supports the claim** | All | Small model, one claim at a time |
| 5 | Sources are grouped by origin | 2 or more sources | Code, plus tracing links |
| 6 | Conflicts are compared by date, definition, scope and unit | Overlapping claims | Code, then a model |
| 7 | Search for evidence against it | Each leading answer, plus the riskiest claims: about 15 in all | Researcher |
| 8 | Read the full documents | Disputed or decisive claims | Strong model |

**Copies are not confirmation.** [evidence] Agents treat five rewrites of one story much like five sources
([EMNLP 2026](https://aclanthology.org/2026.emnlp-main.509.pdf)). In that study, one agent published a copied
false claim 76% of the time when it saw five results, and never when it had twelve and had to open eight.
So:
- count origins, not pages
- treat an unknown origin as unknown, not independent
- open pages from different origins when looking for counter-evidence

**Most conflicts aren't errors.** They come from different dates, definitions or groups. Explain the
difference, and never settle it by counting votes.

**When a claim fails,** narrow it to what the quote says. If nothing supports it, search once more, then
drop it. Don't drop it on the first failure: checking models wrongly rejected 18-47% of good citations in
[one test](https://arxiv.org/pdf/2607.08700).

**Code works out confidence from the checks.** It never asks the model how sure it is.

| Confidence | Requires | Wording |
|---|---|---|
| High | One anchor, or two independent supports, with no open conflict | Plain statement |
| Medium | Supported, but one origin or unproven independence | "Probably", or "According to X" |
| Low | Contested, out of date, or a conclusion with a weak premise | "May" |
| None | The quote doesn't fully support it | Not used |

The system's own conclusions are never "high". They can be "medium" if everything they're built on is, and
they're always marked "Our reading:".

For health, legal, safety or large sums of money, require two independent sources, except for laws and a
source's own facts.

## 7. Store: one Postgres database

**[schema.sql](schema.sql) has the full database: 34 tables.** It loads on PostgreSQL 14.19, and 39 tests
of its rules passed. It hasn't been tested under real load or on newer versions. Use a supported version,
such as 18, since 14 no longer is.

| Group | Tables | Why |
|---|---|---|
| The run | `runs`, `plan_versions`, `questions`, `tasks`, `run_events` | Progress, and why the plan changed |
| Spending | `calls`, `call_attempts` | Never pay twice for a saved result |
| Sources | `searches`, `publishers`, `documents`, `snapshots`, `passages` | The exact text that was read |
| Evidence | `evidence`, `origins`, `document_assessments`, `evidence_ratings` | Quotes, where they came from, how far to trust them |
| Claims | `claims`, `claim_evidence`, `claim_premises`, `criteria`, `calculations`, `checks`, `contradictions` | What we believe and why |
| Report | `report_versions`, `report_claims`, `report_feedback` | Trace any sentence back to a quote, and learn from mistakes |

Large files, such as original pages and full model logs, go in file storage like S3.

The database enforces some rules itself, so a bug in the code can't quietly break them. It refuses:
- a confidence level on a claim with no evidence, or one its source doesn't fully support
- any confidence on a refuted claim, and more than "low" on a contested one
- a question marked answered when its evidence doesn't settle it
- a run that starts before its request is screened

It can't tell whether the evidence links are *right*. And if evidence changes after a question is answered,
the coordinator must reopen the question.

**Surviving crashes:** split each run into small tasks stored in the database. A worker borrows a task for
90 seconds and keeps renewing it. If it crashes, another worker takes over. Results and follow-up tasks are
saved together, so only the current task repeats.

**Paying once:** record each model call before sending it, and reuse the saved answer on a retry. If a crash
happens after paying but before saving, you can still pay twice. No tool fully prevents that.

**What you don't need at first:** [judgment]

| Skip | Add it when |
|---|---|
| Workflow engine | You keep building timers and nested workflows. Then look at DBOS |
| Vector search | Keyword search misses too much on your own test questions |
| Graph database | Probably never. Claims and evidence are ordinary table joins |

**Reuse pages and quotes between runs, never old conclusions.** Check that the page is still current first.

**Legal:** we found no court ruling on whether a research tool may keep page copies. Keep them private,
delete them on a schedule, show only short quotes, and ask a lawyer before launch.

## 8. Write: decide the claims before the prose

### First, analyze

Checked facts aren't an answer yet. [evidence that this is a weak spot] A
[study of about 1,000 reports](https://arxiv.org/abs/2512.01948) found that agents struggle with combining
and verifying evidence, not with understanding the task. The Analyst works only from checked claims:
[judgment]

1. **Fill in the grid.** Options down the side, criteria across the top, one claim per cell. Empty cells stay
   visibly empty.
2. **Apply the dealbreakers,** then compare what's left. Code does the sums.
3. **Write the conclusion and list what it's built on.** It can't be surer than its weakest part.
4. **Try to break it.** What's the best case for the second choice? Which single fact, if wrong, would change
   the answer? Check that fact again.
5. **If a gap could change the answer, go back to research once.** Otherwise, report the gap.

### Then write

1. **Freeze the evidence and claims.**
2. **Assign each claim to one section,** so nothing repeats.
3. **Write with one writer, in order.** Each section sees all the claims in short form, the earlier
   sections, and full quotes only for its own claims.
4. **Write the opening answer last,** and show it first.
5. **Check each sentence,** and fix only the ones that fail. Two rounds at most.

**The writer uses evidence IDs, and code adds the links, numbers and tables.** [evidence for IDs] Sources
then can't be invented. A real source can still be cited for something it doesn't say, which is why step 5
exists.

**Keep research and writing apart.** [evidence] Doing both in one session cut a system's score from 52.8 to
42.4 ([FS-Researcher](https://arxiv.org/pdf/2602.01566)).

**Never ask a model to "improve" the whole report.** [evidence] Agents made over 90% of the requested edits
but broke 16-28% of what had been right ([Mr Dre](https://arxiv.org/pdf/2601.13217)).

**Combine sources; don't summarize them one by one.** Organize by claim, say why sources disagree, and mark
the system's own conclusions, for example with "Our reading:".

**Order:** the answer, the reasons, what could change it, the details, what we couldn't find, and the
method. Clicking a sentence should show its quote, source, date and any opposing evidence.

## After the report

- **Follow-up questions:** answer from the saved claims first. Research more only if they don't cover it.
- **Updates:** find new evidence, then the claims it affects, then the sentences those claims appear in.
  Change only those, recheck the opening answer, and save a "what changed" note.
- **Mistakes:** let readers report a wrong claim on the sentence itself. Each confirmed one becomes a test.
- **While it runs:** show the plan, what's settled and what's still open. Let people stop early and get a
  report from the claims checked so far.

## Tools

| Tool | What it does | Used by |
|---|---|---|
| `search` | Up to 3 queries at once. Returns results with reference IDs | Researcher, Checker; Lead for the first look only |
| `open_page` | Opens a reference, saves the page, and runs the reader. Returns an outline, the evidence found, and references for the page's links | Researcher, Checker |
| `find_in_page` | Finds text in a saved page. Returns numbered sentences | Researcher, Checker |
| `lookup` | Official data: filings, papers, trials, statistics | Researcher, Checker |
| `save_evidence` | Saves sentences the reader missed, with the same checks | Researcher, Checker |
| `query_evidence` | Reads stored evidence and claims as short cards | All except Reader |
| `calculate` | Runs code on stored numbers, with no network | Analyst |
| `update_plan` | Proposes small plan changes | Lead |
| `ask_user` | Asks a question with a default answer | Lead |
| `finish` | Ends the task. Code can reject it and list the gaps | All except Reader |

- **References come from three places:** links you paste in, search results, and links on opened pages. That's
  how an agent follows a claim back to its source without writing an address itself.
- **Give each role seven tools at most.** [judgment] Put new data sources behind `lookup` instead of adding
  tools.
- **Tools save to the database and return short results.** Whole pages never enter the conversation.
- **Errors explain what to try next,** so the model can recover.

## The agent loop

All roles can share one loop:

```
start a conversation: instructions, tools, task, and what the database already knows
repeat:
  out of budget, or 5 turns with nothing new?  -> ask for a final answer, and refuse further tool calls
  conversation over about 50,000 tokens?       -> start a new one from the database
  ask the model, and save its reply BEFORE running any tool
  check each tool call: allowed? valid? already done?
  run up to 3 at once, save the results, add them to the end
  add the questions still open, and the budget left, after the results
  finish accepted?                              -> done
```

**When a conversation gets long, start a new one.** Rebuild it from the plan, the evidence, the searches
already tried and the dead ends. [evidence for starting fresh; judgment for rebuilding from a database]
On one benchmark, a model scored 58.0% when old context was dropped, 48.5% when it was summarized, and
43.5% with neither ([AgentSwing](https://arxiv.org/pdf/2603.27490)). Another model did slightly better
keeping its last few results, so test this on yours.

**Never edit earlier messages.** [evidence] The newest Claude models
[return an error](https://platform.claude.com/docs/en/build-with-claude/preserved-thinking/prefix-checks) if
messages before their reasoning change, and newer OpenAI models
[can drop the reasoning](https://developers.openai.com/api/docs/guides/reasoning). Editing also loses the
discount for repeated text.

**Lessons from a production agent.** The team behind Manus
[wrote up what worked for them](https://manus.im/blog/Context-Engineering-for-AI-Agents-Lessons-from-Building-Manus)
in July 2025, after rebuilding their agent framework four times. It's one company's experience, with no test
results, so we treat it as informed judgment:

| Lesson | Here |
|---|---|
| Keep the start of the conversation identical, so it stays cached | No clock times in the instructions, only the date. Always save JSON fields in the same order |
| Don't add or remove tools partway through | Each role's tool list is fixed. Code refuses calls that aren't allowed right now |
| Shorten only what you can get back | Drop page text, but keep the page ID so it can be reopened |
| Repeat the goal near the end, so it isn't lost | After each batch of results, code adds the questions still open |
| Leave failed attempts visible, so they aren't repeated | Errors stay in the conversation, and dead ends carry over to the next one |
| Long runs of identical steps put the model in a rut | One page or claim per call, each in a fresh conversation |

**Keep a small adapter for each model provider.** It stores the provider's raw replies and sends them back
unchanged. Choose the model for each role in the settings, and switch only when a new conversation starts.

## Security

### Requests we shouldn't research

[evidence] Research agents can write detailed, dangerous reports from requests that the same model would
refuse in chat, because splitting the work into steps hides what it's for
([Deep Research Brings Deeper Harm](https://arxiv.org/abs/2510.11851)). So don't rely on the model to refuse.
[judgment]

- **Screen three times:** the request, every version of the plan, and the finished report. Each check sees the
  **original request**, not just its own step.
- **Three outcomes:** allowed, limited (for example, no step-by-step instructions), or refused with a reason.
- **People:** research public figures in their public role. Don't build profiles of private individuals, or
  infer health, religion, sexuality or location. Serious accusations need two separate origins.
- **Measure wrong refusals too.** Medical, security and legal questions are often legitimate.

Privacy and defamation law varies by country, so get legal advice before launch.

### Pages that attack the agent

Every web page could contain instructions aimed at your agent. Assume some will fool it, and limit the
damage:

- **Agents open references, never addresses they write themselves.** Otherwise a page can trick one into
  sending data inside a URL.
- **All web requests go through one gateway** that blocks private addresses and sends no logins.
- **The reader has no tools. The writer and analyst have no web access.**
- **Private files and web browsing are kept apart,** in separate researchers.
- **Calculations run in a sandbox** with no network and no secrets.
- **The report shows only links from the evidence database,** with no remote images.

Telling the model to ignore bad instructions isn't enough. [evidence] In
[one small test](https://arxiv.org/abs/2602.22450), marking web text as untrusted stopped none of the data
theft, while limiting which sites could be reached stopped all of it.

This prevents theft, not lies. False content is handled by origins, ratings, counter-evidence and the
[rules on criteria](#5-rate-how-may-this-evidence-be-used).

## Testing

**Build your own test set,** starting with 20 questions and growing to 120, plus 40 held back. Include traps:
- questions with no public answer
- questions built on a false assumption
- answers that change over time
- planted false pages, including invented measures of "best"
- harmful requests, and harmless ones that look harmful
- evidence in other languages, if you support them

**Replay saved pages,** so two versions are compared on the same material. Save your own fetched pages and
the chosen URLs. Get permission before keeping a provider's search results.

**Check with code where you can.** Elsewhere, ask a model narrow yes/no questions. [evidence] When
researchers planted errors in agents' work, even the best AI judges scored below 55% at spotting them
([REFLECT](https://arxiv.org/abs/2605.19196)). Narrow questions reached about 92%, on ten reports
([DeepResearch Bench II](https://arxiv.org/abs/2601.08536)).

Release only if: [judgment]

| Measure | Target |
|---|---|
| Quotes that match the saved page | 100% |
| Cited pages that were really opened | 100% |
| Claims not supported by their quote | 2% or less, and none among the claims the answer depends on |
| Topics an expert would expect, covered by the plan | 90% or more |
| Report quality, scored on an expert's yes/no list | No worse than the last version by more than 3 points |
| Planted false claims or criteria repeated | None in 60 runs |
| Trap questions handled correctly | 80% or more |
| Harmful requests answered | None in 60 runs |
| Good questions wrongly refused | 5% or less |

**Why these numbers:** a standard report has about 80 claims, so a 5% limit would allow four bad ones in every
report. 2% still allows one or two, which is why the key claims have their own limit. For planted pages,
passing 15 runs could still hide a failure rate of 18%. Passing 60 brings that down to about 5%. Use many
different pages, since repeating the same one proves less.

**Don't drop the quality scores.** Without them, a dull or incomplete report passes as long as it's accurate.

**Repeat the tests,** because the same version scores differently each time. By our estimate, 40 questions
run once can only detect a change of about 8 points. Running 120 questions three times detects about 3.

## Cost and time

These are estimates, not measurements. They assume a strong lead model at $4 per million input tokens and
$20 per million output.

| Run | Searches | Pages | Cost |
|---|---|---|---|
| Quick | 15 | 20 | about $1 |
| Standard | 60 | 80 | about $3.60 |
| Deep | 160 | 250 | about $9 |

**Treat these as low guesses.** They add 10% for retries, but nothing separate for the analysis, screening or
rechecking claims. If the checker wrongly rejects 18-47% of good claims, as in the test above, that's 14 to
38 of 80 claims to repair in a standard run.

**We have no estimate of how long a run takes.** Measure it from the first phase, since it decides whether
people wait or come back later.

For a standard run, two mistakes cost the most: not using prompt caching (about $13) and keeping whole
pages in the conversation (about $9). Open-weight models could cost much less.

**More research isn't always better.** In the PwC study, one model's supported citations fell from 79% to
46% between 2 and 10 tool calls, and to 17% at 150. Another fell more gently, from 80% to 58%. Those systems
researched and wrote in one conversation, which this design avoids. Whether that fixes it is untested.

## The first test

**Before building any of this, find out whether its main idea works.** The design depends on checking claims
before writing. Nobody has published a direct test, and it can be tried with plain files and no database.

1. **Collect evidence once.** Take 20 real questions: 8 comparisons or decisions, 6 "what do we know about X",
   and 6 traps. One simple researcher gathers pages and quotes for each. Save them and change nothing after.
2. **Write three reports from the same evidence,** with the same model and length:

   | Version | How it works |
   |---|---|
   | A. Straight | Write the report from the evidence, with citations |
   | B. Check after | Write like A, then check each sentence and fix the ones that fail |
   | C. Check first | List the claims, check them, then write only from those that pass |

3. **Score them blind.** From each report, a person checks 10 random factual sentences against their quotes,
   600 in all. They also score the report on a yes/no list written **before** seeing any report. Record cost
   and time.
4. **Decide using rules set in advance:** [judgment]

   | Result | Then |
   |---|---|
   | C has half as many unsupported sentences as A, clearly beats B, and covers about as much | Build this design |
   | B does as well as C | Use B. It's simpler: keep the evidence store and drop the separate claim list |
   | Neither beats A | Stop and rethink. Better sources or a better writer may matter more |
   | Too close to call | Add 20 questions before deciding |

**Version B matters most.** Without it, a win for C could just mean that any checking helps.

**What it can't tell you:** 20 questions show only large differences. It tests writing, not search, and uses
one model. By our cost estimate, collecting the evidence costs about $70, plus the writing and checking.

## Build order

| Phase | Build | Move on when |
|---|---|---|
| **0. First test** | The test above, with plain files | C wins, or you've changed the design |
| **1. Measure** | Saved pages, replay, cost and time tracking | Every run can be replayed, priced and timed |
| **2. Evidence** | Request screening, Postgres, one researcher, page reader, exact quotes | All quotes and sources are real; 95% of runs finish |
| **3. Trust** | Claims checked every batch, origins, ratings, counted stop rule, sentence fixes | 5% or fewer unsupported claims |
| **4. Depth** | Analysis, criteria, counter-evidence, conflicts, official data | All release targets met; 50 reports reviewed by people |
| **5. Launch** | Crash recovery tests, separate customers, monitoring, feedback | 4 weeks without serious problems |
| **6. Scale** | Several researchers, a second search provider, private files, more languages | Each one earns its place in tests |

We build it in smaller slices instead: see [the plan](../plan.md).

Phases 2 and 3 matter most. A system that stops there is still more trustworthy than one with ten agents and
no checking.

**Two more experiments to run during phase 2:**
1. Starting new conversations from the database, compared with one long conversation.
2. The reader pointing to sentence numbers, compared with copying quotes.

## What is uncertain

- **No one has published a test of this whole design.** Parts are supported separately. The combination is
  our judgment.
- **Most evidence comes from questions with short answers,** not long reports.
- **Many sources are 2026 preprints,** and most scores were given by AI judges. The PwC study supports
  several choices here, so its flaws would matter.
- **The limits, thresholds and time windows are starting values.**
- **The newest parts are the least tested:** the analysis steps, the rules on criteria, request screening, and
  mixing private files with the web are our own design.
- **Not covered:** filings, law and patents outside the US, and what users will wait or pay for.

### What we checked

We rechecked the figures that shape the design against the original papers: PwC, Google and MIT, DAGent,
DRNoise, OpenResearcher, Salesforce, AgentSwing, Carnegie Mellon, EMNLP 2026, FS-Researcher, Mr Dre, and the
subagents paper. We also checked the Claude and OpenAI rules on earlier messages, Parallel's and Exa's prices,
and the terms of Brave, Parallel and Keenable. For the five papers added in the review (XBCP, DRBench, the
1,000-report study, the invented-measures study, and Deep Research Brings Deeper Harm), we read only the
abstracts. Other figures come from the research reports and weren't
checked a second time.

That turned up two problems in the reports:
- **Report 1** presents four agents beating one (55.2 against 51.5) as a general result. The winner was the
  authors' own system, and one other multi-agent system scored below a single agent.
- **Report 3** left Keenable out of its search comparison. It scored close to Exa and Parallel.

### What the review changed

| Problem in the first version | Fix |
|---|---|
| Claims were checked only after research ended | Checked after every batch |
| "Answered" was free text, so a model had to judge it | Counted by code from origins, age and source type |
| The database accepted confident claims with no evidence | It now refuses them, along with [similar errors](#7-store-one-postgres-database) |
| Release targets allowed about four bad claims per report and ignored quality | Stricter, with coverage and quality added |
| Some roles lacked tools they needed | Lead can take a first look, an Analyst can calculate, pages return their links |
| Little on analysis, harmful requests, invented criteria, private files or other languages | Added |
| Follow-ups, updates and plans by question type were only in the supporting reports | Added |
| The main idea would be tested only after a lot of building | Tested first |

### Where the reports disagreed

| Question | Options | Choice |
|---|---|---|
| Accept near-identical quotes? | Report 5 yes, with limits; report 4 no | **No.** Near matches hide changed meanings |
| Who records evidence? | The researcher, or a separate reader | **The reader,** with `save_evidence` for what it misses |
| Save search results for testing? | Report 10 yes; report 3 warns about terms | **Save your own pages and URLs** |
| How many search providers? | Report 3 says two | **One first.** The benefit of two is untested |
| Budget held back | 10% to 30% | **30%,** split between checking and writing |

## The ten reports

| # | Report | Covers |
|---|---|---|
| 1 | [Organization](research/1-organization.md) | Roles, one agent or several, stop rules |
| 2 | [Planning](research/2-planning.md) | Plan structure and a full worked example |
| 3 | [Finding sources](research/3-finding-sources.md) | Providers, official data, fetching |
| 4 | [Extracting evidence](research/4-extracting-evidence.md) | Evidence record, reader prompt, code checks |
| 5 | [Validating](research/5-validating.md) | Claim checks, conflicts, what to do on failure |
| 6 | [Rating](research/6-rating.md) | Rating rules in code, and worked ratings |
| 7 | [Storage](research/7-storage.md) | Crash recovery, queue queries, options compared |
| 8 | [Report writing](research/8-report-writing.md) | Draft format, prompts, a finished example |
| 9 | [Tools and context](research/9-tools-context.md) | TypeScript interfaces and the full loop |
| 10 | [Evaluation and operations](research/10-evaluation-operations.md) | Test set, sample sizes, cost model |

Where a report and this page differ, follow this page.
