import assert from "node:assert/strict";
import { test } from "node:test";
import { Notes } from "../src/notes.ts";

const text = "# Locks\n\nThe X1 weighs 1.7 kg. It costs €200.\n\n| Lock | Grade |\n| --- | --- |\n| X1 | Diamond |";
function notes(maxChars = 1000) {
  const n = new Notes(maxChars);
  n.addPage({ url: "https://a.test", title: "Locks", text });
  return n;
}

test("copies the exact words from the page", () => {
  const { quote } = notes().addQuote({ page: 1, from: 2, to: 2, claim: "The X1 weighs 1.7 kg." });
  assert.deepEqual(quote, { number: 1, page: 1, from: 2, to: 2, text: "The X1 weighs 1.7 kg.", claim: "The X1 weighs 1.7 kg." });
});

test("several sentences keep everything between them, such as a table's layout", () => {
  const { quote } = notes().addQuote({ page: 1, from: 4, to: 5, claim: "c" });
  assert.equal(quote.text, "| Lock | Grade |\n| --- | --- |\n| X1 | Diamond |");
});

test("every quote is really in its page", () => {
  const n = notes();
  for (let from = 1; from <= 5; from++) for (let to = from; to <= 5; to++) assert.ok(text.includes(n.addQuote({ page: 1, from, to, claim: "c" }).quote.text));
});

test("pages and quotes are numbered from 1, and a page read twice counts as one source", () => {
  const n = notes();
  assert.equal(n.addPage({ url: "https://b.test", text: "Hi." }).number, 2);
  assert.equal(n.addPage({ url: "https://a.test", text: "Changed since." }).number, 3);
  assert.equal(n.addQuote({ page: 3, from: 1, to: 1, claim: "c" }).quote.text, "Changed since.");
  assert.equal(n.addQuote({ page: 1, from: 1, to: 1, claim: "c" }).quote.number, 2);
  assert.deepEqual(n.sources, ["https://a.test", "https://b.test"]);
});

test("the same words for the same claim are saved once", () => {
  const n = notes();
  assert.equal(n.addQuote({ page: 1, from: 2, to: 2, claim: "c" }).isNew, true);
  const again = n.addQuote({ page: 1, from: 2, to: 2, claim: "c" });
  assert.deepEqual([again.isNew, again.quote.number, n.quotes.length], [false, 1, 1]);
  assert.equal(n.addQuote({ page: 1, from: 2, to: 2, claim: "another" }).isNew, true);
});

test("mistakes say what would be right", () => {
  const n = notes(30);
  assert.throws(() => n.addQuote({ page: 7, from: 1, to: 1, claim: "c" }), /no page 7.*1 to 1/);
  assert.throws(() => n.addQuote({ page: 1, from: 5, to: 6, claim: "c" }), /sentences 1 to 5/);
  assert.throws(() => n.addQuote({ page: 1, from: 0, to: 1, claim: "c" }), /sentences 1 to 5/);
  assert.throws(() => n.addQuote({ page: 1, from: 3, to: 2, claim: "c" }), /before/);
  assert.throws(() => n.addQuote({ page: 1, from: 1, to: 5, claim: "c" }), /fewer sentences/);
  assert.throws(() => new Notes(30).addQuote({ page: 1, from: 1, to: 1, claim: "c" }), /haven't read any pages/);
  assert.equal(n.quotes.length, 0);
});
