import assert from "node:assert/strict";
import { test } from "node:test";
import { describeError } from "../src/errors.ts";

test("includes the cause, which is where fetch puts the real reason", () => {
  const error = new TypeError("fetch failed", { cause: new Error("getaddrinfo ENOTFOUND nowhere.test") });
  assert.equal(describeError(error), "fetch failed: getaddrinfo ENOTFOUND nowhere.test");
});

test("an error with no message still says something", () => {
  assert.equal(describeError(Object.assign(new Error(""), { code: "ECONNREFUSED" })), "ECONNREFUSED");
  const both = new AggregateError([new Error("connect ECONNREFUSED ::1:5433"), new Error("connect ECONNREFUSED 127.0.0.1:5433")]);
  assert.equal(describeError(both), "connect ECONNREFUSED ::1:5433; connect ECONNREFUSED 127.0.0.1:5433");
  assert.equal(describeError(new RangeError("")), "RangeError");
});

test("things that aren't errors, and errors that cause themselves, are fine too", () => {
  assert.equal(describeError("oops"), "oops");
  const loop = new Error("loop");
  loop.cause = loop;
  assert.match(describeError(loop), /^loop/);
});
