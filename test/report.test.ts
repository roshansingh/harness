import assert from "node:assert/strict";
import { mock, test } from "node:test";
import type { QuoteWithPage } from "../src/notes.ts";
import { addQuotes, checkCitations, describeResearch, writeReport } from "../src/report.ts";

const quote = (number: number, over: Partial<QuoteWithPage> = {}): QuoteWithPage => ({
  number, page: 1, from: 1, to: 1, text: `Words ${number}.`, claim: `Claim ${number}.`, url: `https://a.test/${number}`, title: `Page ${number}`, ...over,
});
const quotes = [quote(1), quote(2), quote(3)];

test("a report that cites saved quotes passes", () => {
  const draft = "# T\n\nIt lasts [1][3].";
  assert.equal(checkCitations(draft, quotes), draft);
});

test("citations that can't be checked are sent back", () => {
  assert.throws(() => checkCitations("It lasts [4].", quotes), /no quote 4.*1 to 3/);
  assert.throws(() => checkCitations("It lasts [0].", quotes), /no quote 0/);
  assert.throws(() => checkCitations("It lasts [1, 2].", quotes), /\[1\]\[2\]/);
  assert.throws(() => checkCitations("It lasts [1-3].", quotes), /\[1\]\[2\]/);
  assert.throws(() => checkCitations("It lasts.", quotes), /no citations/);
  assert.throws(() => checkCitations("See https://a.test [1].", quotes), /URL/);
});

test("with no quotes there's nothing to prove, so the model isn't asked to write", async () => {
  const fetch = mock.method(globalThis, "fetch", async () => { throw new Error("no model call expected"); });
  const report = await writeReport({ goal: "Pick a lock", questions: ["q"] }, { findings: "The X1 is best.", sources: [], quotes: [] });
  fetch.mock.restore();
  assert.equal(fetch.mock.callCount(), 0);
  assert.match(report, /^# Pick a lock\n\n.*no quotes/s);
  assert.doesNotMatch(report, /X1/);
});

test("each citation links to its page, and the words behind it are listed once", () => {
  const report = addQuotes("# T\n\nIt lasts [3]. It costs [1][3].", quotes);
  assert.match(report, /It lasts \[\[3\]\]\(<https:\/\/a\.test\/3>\)\. It costs \[\[1\]\]\(<https:\/\/a\.test\/1>\)\[\[3\]\]/);
  const list = report.slice(report.indexOf("## Quotes"));
  assert.equal(list, "## Quotes\n\n**[1]** [Page 1](<https://a.test/1>)\n\n> Words 1.\n\n**[3]** [Page 3](<https://a.test/3>)\n\n> Words 3.\n");
});

test("a quote keeps its lines, and a page without a title shows its address", () => {
  const report = addQuotes("x [1]", [quote(1, { text: "| a |\n| - |\n\n| b |", title: undefined })]);
  assert.match(report, /\*\*\[1\]\*\* \[https:\/\/a\.test\/1\]\(<https:\/\/a\.test\/1>\)\n\n> \| a \|\n> \| - \|\n>\n> \| b \|\n/);
});

test("a page can't break out of its quote or link", () => {
  const odd = quote(1, { text: "<script>x</script> costs < 5", title: "A [b](https://evil.test)", url: "https://a.test/x_(y)>z w" });
  const report = addQuotes("x [1]", [odd]);
  assert.doesNotMatch(report, /<script/);
  assert.match(report, /costs < 5/); // ordinary text is left alone
  assert.match(report, /\[A \\\[b\\\]\(https:\/\/evil\.test\)\]\(<https:\/\/a\.test\/x_\(y\)%3Ez%20w>\)/);
});

test("the writer sees each quote's words, claim, page and date, but no addresses", () => {
  const text = describeResearch({ goal: "g", questions: ["q"] }, { findings: "f [1]", sources: [], quotes: [quote(1, { publishedAt: "2026-01-02" })] });
  for (const part of ["[1]", "Words 1.", "Claim 1.", "Page 1", "2026-01-02", "f [1]"]) assert.ok(text.includes(part), part);
  assert.doesNotMatch(text, /https:/);
});

// --- What's in a quote mustn't be mistaken for our own citations ---

const shown = (text: string) => describeResearch({ goal: "g", questions: ["q"] }, { findings: "f [1]", sources: [], quotes: [quote(1, { text })] }).match(/Quote: (.*)/)![1];

test("a page's own footnotes aren't shown to the writer, so they can't become our citations", () => {
  assert.equal(shown("It lasts 10 years.[3] It's light [4, 5]."), "It lasts 10 years. It's light.");
  assert.equal(shown("It lasts.[[3]](https://a.test/#cite-3) It's \\[6\\] light."), "It lasts. It's light.");
  assert.equal(shown("The [X1] won in 2024 [sic]."), "The [X1] won in 2024 [sic].");
});

test("the writer sees a link's words but not its address, so copying it can't fail the report", () => {
  assert.equal(shown("Says [the lab](https://lab.test/a_(b).html \"Lab\")."), "Says the lab.");
  assert.equal(shown("See https://www.lab.test/a?b=1 or <http://x.test>."), "See lab.test or <x.test>.");
  assert.equal(shown("Range (4.5 km) fell [by 3%] (a lot)."), "Range (4.5 km) fell [by 3%] (a lot).");
});

test("addresses in the findings are shortened too, and their citations are kept", () => {
  const text = describeResearch({ goal: "g", questions: ["q"] }, { findings: "Lasts [1] (https://a.test/x)", sources: [], quotes });
  assert.match(text, /Lasts \[1\] \(a\.test\)/);
});

test("the report still lists the quote exactly as it was on the page", () =>
  assert.match(addQuotes("x [1]", [quote(1, { text: "Ten years.[3] [Lab](https://lab.test)" })]), /> Ten years\.\[3\] \[Lab\]\(https:\/\/lab\.test\)\n/));

test("HTML in a page's title is made harmless", () =>
  assert.match(addQuotes("x [1]", [quote(1, { title: "<img src=x onerror=alert(1)>" })]), /\[&lt;img src=x/));
