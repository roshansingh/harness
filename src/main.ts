// The whole harness: four stages, each passing its result to the next.
import { mkdir, writeFile } from "node:fs/promises";
import { research } from "./agent.ts";
import { clarify } from "./clarify.ts";
import { config } from "./config.ts";
import { createLogger } from "./logger.ts";
import { makePlan } from "./plan.ts";
import { writeReport } from "./report.ts";
import { askUser, print } from "./terminal.ts";

const log = createLogger("main");

const request = await askUser("What do you want to research?\n> ");
if (!request) throw new Error("Please type something to research");

const clarifications = await clarify(request);
const plan = await makePlan(request, clarifications);
const result = await research(plan);

// Save the research first. It's the expensive part, so don't lose it if the report fails.
const slug = request.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 50).replace(/^-|-$/g, "");
const path = `${config.REPORTS_DIR}/${new Date().toISOString().slice(0, 10)}-${slug || "report"}`;
await mkdir(config.REPORTS_DIR, { recursive: true });
await writeFile(`${path}.json`, JSON.stringify({ plan, ...result }, null, 2));

log.info("research saved, writing the report", { path: `${path}.json` });
const report = await writeReport(plan, result);
await writeFile(`${path}.md`, report);

print(`\n${report}\nSaved to ${path}.md`);
