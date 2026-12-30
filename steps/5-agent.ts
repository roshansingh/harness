// Step 5: the agent loop. It uses a small ready-made plan, so you can rerun it easily.
import { mkdir, writeFile } from "node:fs/promises";
import { research } from "../src/agent.ts";
import type { Plan } from "../src/plan.ts";

const plan: Plan = {
  goal: "Help a commuter in Germany protect a €2,000 e-bike from theft.",
  questions: [
    "Which types of bike lock perform best in independent tests?",
    "What does bicycle theft insurance in Germany typically cost and require?",
    "How well do GPS trackers work for recovering stolen e-bikes?",
  ],
};

const result = await research(plan);

console.log(`\n--- Findings ---\n\n${result.findings}`);
console.log(`\n--- Pages read ---\n\n${result.sources.join("\n")}`);

// Save everything, so step 6 can write a report without paying for the research again.
await mkdir("reports", { recursive: true });
await writeFile("reports/research.json", JSON.stringify({ plan, ...result }, null, 2));
console.log("\nSaved to reports/research.json");
