import assert from "node:assert/strict";
import { test } from "node:test";
import { cutPage, MAX_SENTENCE_CHARS, numberSentences, splitSentences } from "../src/sentences.ts";

const split = (text: string) => splitSentences(text).map((s) => text.slice(s.start, s.end));

test("splits sentences, and a line break always ends one", () => {
  assert.deepEqual(split("It fell by 12% in 2025. It rose later."), ["It fell by 12% in 2025.", "It rose later."]);
  assert.deepEqual(split("# Results\nIt fell."), ["# Results", "It fell."]);
  assert.deepEqual(split("  One.  \n\n \n  Two.  "), ["One.", "Two."]);
});

test("a full stop that doesn't end a sentence doesn't split it", () => {
  assert.deepEqual(split("Dr. Smith said no. The U.S. Army agreed."), ["Dr. Smith said no.", "The U.S. Army agreed."]);
  assert.deepEqual(split("J. Smith left. He won."), ["J. Smith left.", "He won."]);
  assert.equal(split("Range was 4.5 km, says [the lab](https://lab.test/a.html).").length, 1);
});

test("lines without words, such as table dividers, aren't sentences", () =>
  assert.deepEqual(split("| Lock | Weight |\n| --- | --- |\n| X1 | 1.7 kg |"), ["| Lock | Weight |", "| X1 | 1.7 kg |"]));

test("numbers go in front of each sentence, and the page keeps its layout", () =>
  assert.equal(numberSentences("# Locks\n\nOne [1]. Two.\n| --- |"), "[s1] # Locks\n\n[s2] One [1]. [s3] Two.\n| --- |"));

test("numbers are all that's added", () => {
  const text = "One.\n\n- Two.\n- Three “quoted”.";
  assert.equal(numberSentences(text).replace(/\[s\d+\] /g, ""), text);
});

test("a long page is cut at the end of a sentence", () => {
  const text = "One is here. Two is here. Three is here.";
  assert.deepEqual(cutPage(text, 30), { text: "One is here. Two is here.", total: 3 });
  assert.deepEqual(cutPage(text, 1000), { text, total: 3 });
});

test("a first sentence longer than the limit is still cut", () => {
  assert.deepEqual(cutPage("word ".repeat(100), 50), { text: "word ".repeat(10), total: 1 });
});

// Quotes depend on this: sentence 7 must mean the same thing to the model and to our code.
test("cutting a page doesn't change the numbers of the sentences that are left", () => {
  const text = "Dr. A said no. Costs 4.5 km.\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\nEnd of it. U.S. law. Last one here.";
  const all = splitSentences(text);
  for (let max = 20; max <= text.length; max++) {
    const left = splitSentences(cutPage(text, max).text);
    assert.deepEqual(left, all.slice(0, left.length));
  }
});

// --- Messy pages ---

test("a ? or ! inside a web address doesn't end a sentence", () => {
  const text = "See [the report](https://a.test/view?id=12&x=1) for more. Or https://b.test/?q=a!b now. Really? Yes!";
  assert.deepEqual(split(text), ["See [the report](https://a.test/view?id=12&x=1) for more.", "Or https://b.test/?q=a!b now.", "Really?", "Yes!"]);
});

test("languages that don't put a space between sentences are still split", () =>
  assert.deepEqual(split("电池很好。它很轻。"), ["电池很好。", "它很轻。"]));

test("a very long sentence becomes several pieces, each short enough to quote", () => {
  for (const text of ["word ".repeat(400), "x".repeat(2000), "😀a".repeat(700), `${"y".repeat(450)} ${"z".repeat(700)} end`]) {
    const pieces = split(text);
    assert.ok(pieces.length > 1);
    assert.ok(pieces.every((p) => p.length <= MAX_SENTENCE_CHARS && p.isWellFormed()));
    assert.equal(pieces.join("").replace(/\s/g, ""), text.replace(/\s/g, "")); // nothing is lost
  }
  assert.ok(split("word ".repeat(400)).every((p) => /^word.*word$/.test(p))); // between words if possible
});

test("cutting a page with one huge line keeps most of it", () => {
  const { text, total } = cutPage(`# Title\n${"word ".repeat(6000)}`, 20_000);
  assert.ok(text.length > 19_000 && text.length <= 20_000);
  assert.ok(splitSentences(text).length < total); // so the model is told it was cut
});

test("cutting inside a very long sentence doesn't change the numbers either", () => {
  const text = `Start. ${"a".repeat(450)} ${"b".repeat(300)} ${"word ".repeat(300)}${"c".repeat(900)} end. Last.`;
  const all = splitSentences(text);
  for (let max = 500; max <= text.length; max += 7) {
    const left = splitSentences(cutPage(text, max).text);
    assert.deepEqual(left, all.slice(0, left.length));
  }
});
