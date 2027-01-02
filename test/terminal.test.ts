import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { askUser } from "../src/terminal.ts";

test("returns what was typed, without spaces around it", async () => {
  const input = new PassThrough();
  const answer = askUser("? ", { input, output: new PassThrough() });
  input.write("  hello \n");
  assert.equal(await answer, "hello");
});

// Ctrl-D, or piped input that runs out. Waiting for more would hang the program.
test("says so when the input ends before an answer", { timeout: 2000 }, async () => {
  const input = new PassThrough();
  const answer = askUser("? ", { input, output: new PassThrough() });
  input.end();
  await assert.rejects(answer, /input ended/);
});
