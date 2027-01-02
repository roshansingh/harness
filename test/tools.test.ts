import assert from "node:assert/strict";
import { test } from "node:test";
import { Notes } from "../src/notes.ts";
import { readablePage, runTool, showPage } from "../src/tools.ts";

const show = (page: Parameters<typeof readablePage>[1], max: number) => {
  const { total, ...rest } = readablePage("https://a.test", page, max);
  return showPage(new Notes(1000).addPage(rest), total);
};

test("a page shows its number, title and date, then numbered sentences", () =>
  assert.equal(show({ title: "\n  Locks\n ", published_at: "2026-11-08T10:00:00Z", content: "One. Two." }, 100),
    "Page 1\n\nTitle: Locks\n\nPublished: 2026-11-08\n\n[s1] One. [s2] Two."));

test("a page that was cut says so", () =>
  assert.match(show({ content: "One is here. Two is here." }, 15), /\[s1\] One is here\.\n\n\[Cut off: this is the first 1 of 2 sentences\]$/));

test("a page that's one huge line says so too", () =>
  assert.match(show({ content: "word ".repeat(2000) }, 5000), /\[Cut off: this is the first \d+ of \d+ sentences\]$/));

test("pictures, empty links and big gaps are left out", () =>
  assert.equal(show({ content: "![logo](https://a.test/x.png)\n\nOne.\n\n\n\n\n[](https://a.test)Two." }, 100), "Page 1\n\n[s1] One.\n\n[s2] Two."));

test("a page with no words is an error, so the agent tries another", () => {
  for (const content of ["", "![logo](https://a.test/x.png)", "---\n***"]) assert.throws(() => show({ content }, 100), /no readable text/);
});

// --- save_quote ---

const read = () => {
  const notes = new Notes(1000);
  notes.addPage({ url: "https://a.test", text: "One. Two. Three." });
  return notes;
};
const save = (notes: Notes, args: object) => runTool("save_quote", JSON.stringify(args), notes);

test("save_quote shows the model the words it picked", async () => {
  const notes = read();
  assert.equal(await save(notes, { page: 1, from: 2, to: 3, claim: "Two comes before three." }), 'Saved as quote 1: "Two. Three."');
  assert.equal(await save(notes, { page: 1, from: 2, to: 3, claim: "Two comes before three." }), 'Already saved as quote 1: "Two. Three."');
  assert.equal(notes.quotes.length, 1);
});

test("save_quote understands s2 as well as 2", async () => {
  const notes = read();
  assert.match(await save(notes, { page: "1", from: "s2", to: "s2", claim: "c" }), /"Two\."/);
});

test("save_quote explains a mistake instead of crashing, and saves nothing", async () => {
  const notes = read();
  for (const args of [{ page: 9, from: 1, to: 1, claim: "c" }, { page: 1, from: "two", to: 2, claim: "c" }, { page: 1, from: 1.5, to: 2, claim: "c" }, { page: 1, from: 1, to: 1, claim: " " }, { page: 1, to: 1, claim: "c" }])
    assert.match(await save(notes, args), /^Error: /);
  assert.equal(notes.quotes.length, 0);
});
