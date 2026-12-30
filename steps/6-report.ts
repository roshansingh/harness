// Step 6: write a report from the research that step 5 saved. No searching, so it's cheap.
import { readFile, writeFile } from "node:fs/promises";
import type { Research } from "../src/agent.ts";
import type { Plan } from "../src/plan.ts";
import { writeReport } from "../src/report.ts";

const saved = JSON.parse(await readFile("reports/research.json", "utf8")) as { plan: Plan } & Research;

const report = await writeReport(saved.plan, saved);
await writeFile("reports/report.md", report);

console.log(`\n${report}\nSaved to reports/report.md`);
