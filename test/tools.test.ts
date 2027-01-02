import assert from "node:assert/strict";
import { test } from "node:test";
import { formatPage } from "../src/tools.ts";

test("a page shows its title and date, then numbered sentences", () =>
  assert.equal(formatPage({ title: "\n  Locks\n ", published_at: "2026-11-08T10:00:00Z", content: "One. Two." }, 100),
    "Title: Locks\n\nPublished: 2026-11-08\n\n[s1] One. [s2] Two."));

test("a page that was cut says so", () =>
  assert.match(formatPage({ content: "One is here. Two is here." }, 15), /\[s1\] One is here\.\n\n\[Cut off: this is the first 1 of 2 sentences\]$/));

test("pictures, empty links and big gaps are left out", () =>
  assert.equal(formatPage({ content: "![logo](https://a.test/x.png)\n\nOne.\n\n\n\n\n[](https://a.test)Two." }, 100), "[s1] One.\n\n[s2] Two."));

test("a page with no words is an error, so the agent tries another", () => {
  for (const content of ["", "![logo](https://a.test/x.png)", "---\n***"]) assert.throws(() => formatPage({ content }, 100), /no readable text/);
});
