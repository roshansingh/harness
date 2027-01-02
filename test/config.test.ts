import assert from "node:assert/strict";
import { test } from "node:test";
import { parseConfig } from "../src/config.ts";

const env = { ...process.env };

test("Langfuse is optional", () => {
  assert.equal(parseConfig({ ...env, LANGFUSE_PUBLIC_KEY: "", LANGFUSE_SECRET_KEY: "" }).LANGFUSE_PUBLIC_KEY, undefined);
});

test("one Langfuse key without the other is a mistake, and isn't printed", () => {
  assert.throws(() => parseConfig({ ...env, LANGFUSE_PUBLIC_KEY: "", LANGFUSE_SECRET_KEY: "sk-hidden" }),
    (e: Error) => /LANGFUSE_PUBLIC_KEY/.test(e.message) && !/sk-hidden/.test(e.message));
});

test("the database address is required", () => {
  assert.throws(() => parseConfig({ ...env, DATABASE_URL: "" }), /DATABASE_URL: is missing/);
});
