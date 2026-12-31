// Step 4: tools are ordinary functions. There is no model anywhere in this file.
import { runTool, TOOLS } from "../src/tools.ts";
import { print } from "../src/terminal.ts";

const query = process.argv[2] ?? "best commuter e-bike under 2000 euro test";

print(`\n1. search: ${query}\n`);
const results = await runTool("search", JSON.stringify({ query }));
print(results);

const url = results.match(/^https?:\/\/\S+$/m)?.[0] ?? "https://example.com";
print(`\n2. read_page: ${url}\n`);
const page = await runTool("read_page", JSON.stringify({ url }));
print(page.slice(0, 800));
print(`... (${page.length} characters in total)`);

print("\n3. When things go wrong, we get text back, not a crash\n");
print(await runTool("read_page", '{"url": "https://example.com/no-such-page"}'));
print(await runTool("read_page", '{"link": "https://example.com"}'));
print(await runTool("send_email", "{}"));

print("\n4. All the model will ever see of these tools\n");
for (const { name, description, parameters } of TOOLS) {
  print(JSON.stringify({ name, description, parameters }, null, 2));
}
