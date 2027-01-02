import assert from "node:assert/strict";
import { get } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { createViewer } from "../src/server.ts";

const server = createViewer(async (path) => (path === "/" ? "my runs" : undefined));
before(() => new Promise<void>((resolve) => void server.listen(0, "127.0.0.1", resolve)));
after(() => void server.close());

const visit = (host: string, path = "/") =>
  new Promise<{ status?: number; body: string }>((resolve, reject) => {
    const { port } = server.address() as AddressInfo;
    get({ host: "127.0.0.1", port, path, headers: { Host: host }, agent: false }, (response) => {
      let body = "";
      response.on("data", (part) => (body += part)).on("end", () => resolve({ status: response.statusCode, body }));
    }).on("error", reject);
  });

test("shows pages to this computer", async () => {
  for (const host of ["localhost:4321", "127.0.0.1:4321", "localhost"])
    assert.deepEqual(await visit(host), { status: 200, body: "my runs" });
  assert.equal((await visit("localhost", "/nope")).status, 404);
});

// A website can point its own name at 127.0.0.1, and then read whatever we answer.
test("refuses a request meant for another name", async () => {
  for (const host of ["attacker.example:4321", "localhost.attacker.example", "not a host"]) {
    const { status, body } = await visit(host);
    assert.equal(status, 403);
    assert.doesNotMatch(body, /my runs/);
  }
});
