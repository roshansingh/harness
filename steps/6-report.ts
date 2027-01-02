// Step 6: write a report from the research that step 5 saved. No searching, so it's cheap.
import { readFile, writeFile } from "node:fs/promises";
import type { Research } from "../src/agent.ts";
import { config } from "../src/config.ts";
import type { Plan } from "../src/plan.ts";
import { writeReport } from "../src/report.ts";
import { print } from "../src/terminal.ts";

const saved = JSON.parse(await readFile(`${config.REPORTS_DIR}/research.json`, "utf8")) as { plan: Plan } & Research;
if (!saved.quotes) throw new Error("This research has no quotes. Run `npm run step5` again first");

const report = await writeReport(saved.plan, saved);
await writeFile(`${config.REPORTS_DIR}/report.md`, report);

print(`\n${report}\nSaved to ${config.REPORTS_DIR}/report.md`);
