import assert from "node:assert/strict";
import { test } from "node:test";
import { numberSentences, splitSentences } from "../src/sentences.ts";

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
  assert.equal(numberSentences("# Locks\n\nOne [1]. Two.\n| --- |", 100).text, "[s1] # Locks\n\n[s2] One [1]. [s3] Two.\n| --- |"));

test("a long page is cut at the end of a sentence, and says how much is missing", () => {
  const page = numberSentences("One is here. Two is here. Three is here.", 30);
  assert.deepEqual(page, { text: "[s1] One is here. [s2] Two is here.", shown: 2, total: 3 });
});

test("a first sentence longer than the limit is still cut", () => {
  const page = numberSentences("word ".repeat(100), 50);
  assert.ok(page.text.length <= 50 + "[s1] ".length);
  assert.deepEqual([page.shown, page.total], [1, 1]);
});

test("a page that fits isn't changed apart from the numbers", () => {
  const text = "One.\n\n- Two.\n- Three “quoted”.";
  assert.equal(numberSentences(text, 1000).text.replace(/\[s\d+\] /g, ""), text);
});
