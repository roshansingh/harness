# Plan: one slice at a time

We grow the agent in `src/` in thin slices. Each one changes what you get from `npm start`, comes with tests, and
leaves you with a working agent, so you can stop after any of them. The ideas come from the
[production design](deep-research-agent/README.md); the part numbers below are its sections.

| Slice | What you gain | Status |
|---|---|---|
| **0. See everything** | Every run is saved in Postgres, shown in a viewer, and traced in Langfuse | Done |
| **1. Real quotes** (part 4) | Each citation shows the exact words behind it | In progress |
| **2. Check the report** (part 6) | Claims their quotes don't support are fixed or removed | |
| **3. Know when to stop** (parts 1, 2) | Code decides when the research is done, and lists any gaps | |
| **4. Pick up where it stopped** (part 7) | A stopped run can carry on without paying twice | |
| **5. Find better pages** (part 3) | More original sources, and the far end of long pages | |
| **6. Judge the sources** (part 5) | A seller's claim is reported as "X says" | |
| **7. Is it true?** (part 6) | Independent sources are counted, and the answer is tested | |
| **8. Reach a conclusion** (part 8) | A comparison, a recommendation, and what would change it | |

## The tasks

**Slice 0: See everything**
- Postgres in Docker, with tables for runs, model calls and tool calls
- Save every step as it happens, and keep going if saving fails
- A small viewer for runs
- Langfuse tracing, which is optional

**Slice 1: Real quotes**
- ✅ Number the sentences in `read_page`, so the model can point to exact text
- ✅ Add a `save_quote` tool: the model picks sentence numbers, and code copies the words
- ✅ Save pages and quotes in the database, and show them in the viewer
- Cite quotes in the report

**Slice 2: Check the report**
- Check in code that every number in a sentence is in its quotes
- Ask a separate model call whether the quotes support each sentence
- Fix or remove only the sentences that fail

**Slice 3: Know when to stop**
- Link each quote to a question in the plan
- Remind the agent each turn which questions are still open
- Let code stop the research, and list the gaps in the report

**Slice 4: Pick up where it stopped**
- Save the conversation after each turn
- Carry on with a stopped run

**Slice 5: Find better pages**
- Search several ways per question: broad, exact, and aimed at the original source
- Add `find_in_page` for long pages
- Follow a claim to where it came from

**Slice 6: Judge the sources**
- Record who is speaking, about what, and when
- Set limits in code on how each source may be used

**Slice 7: Is it true?**
- Count independent origins, not pages
- Search for evidence against the main answer
- Work out high, medium or low confidence in code

**Slice 8: Reach a conclusion**
- Build a comparison table with its gaps visible
- Draft a conclusion, then try to break it

## Left out on purpose

Several researchers at once, private files, and anything needed only for other users. An earlier experiment that
compared three ways of writing reports is on the `first-test` branch.
