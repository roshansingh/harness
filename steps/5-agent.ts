// Step 5: the agent loop. It uses a small ready-made plan, so you can rerun it easily.
import { mkdir, writeFile } from "node:fs/promises";
import { research } from "../src/agent.ts";
import { config } from "../src/config.ts";
import type { Plan } from "../src/plan.ts";
import { print } from "../src/terminal.ts";

const plan: Plan = {
  goal: "Help a commuter in Germany protect a €2,000 e-bike from theft.",
  questions: [
    "Which types of bike lock perform best in independent tests?",
    "What does bicycle theft insurance in Germany typically cost and require?",
    "How well do GPS trackers work for recovering stolen e-bikes?",
  ],
};

const result = await research(plan);

print(`\n--- Findings ---\n\n${result.findings}`);
print(`\n--- Quotes saved ---\n\n${result.quotes.map((q) => `[${q.number}] ${q.text}`).join("\n\n")}`);
print(`\n--- Pages read ---\n\n${result.sources.join("\n")}`);

// Save everything, so step 6 can write a report without paying for the research again.
await mkdir(config.REPORTS_DIR, { recursive: true });
await writeFile(`${config.REPORTS_DIR}/research.json`, JSON.stringify({ plan, ...result }, null, 2));
print(`\nSaved to ${config.REPORTS_DIR}/research.json`);
