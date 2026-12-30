// Step 4: tools are ordinary functions. There is no model anywhere in this file.
import { runTool, TOOLS } from "../src/tools.ts";

const query = process.argv[2] ?? "best commuter e-bike under 2000 euro test";

console.log(`\n1. search: ${query}\n`);
const results = await runTool("search", JSON.stringify({ query }));
console.log(results);

const url = results.match(/^https?:\/\/\S+$/m)?.[0] ?? "https://example.com";
console.log(`\n2. read_page: ${url}\n`);
const page = await runTool("read_page", JSON.stringify({ url }));
console.log(page.slice(0, 800));
console.log(`... (${page.length} characters in total)`);

console.log("\n3. When things go wrong, we get text back, not a crash\n");
console.log(await runTool("read_page", '{"url": "https://example.com/no-such-page"}'));
console.log(await runTool("read_page", '{"link": "https://example.com"}'));
console.log(await runTool("send_email", "{}"));

console.log("\n4. All the model will ever see of these tools\n");
for (const { name, description, parameters } of TOOLS) {
  console.log(JSON.stringify({ name, description, parameters }, null, 2));
}
