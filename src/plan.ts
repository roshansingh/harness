// Stage 2: agree on what to research before spending time and tokens on it.
import type { Clarification } from "./clarify.ts";
import { chatChecked } from "./checked.ts";
import { config } from "./config.ts";
import type { Message, ReplySchema } from "./llm.ts";
import { askUser, print } from "./terminal.ts";

export type Plan = {
  goal: string; // what the finished report should help the user do
  questions: string[]; // what we need to find out to get there
};

const INSTRUCTIONS = `You plan web research. Given a request and the person's answers to some
clarifying questions, write a research plan with:

- goal: one sentence saying what the finished report should help this person do.
- questions: ${config.PLAN_MIN_QUESTIONS} to ${config.PLAN_MAX_QUESTIONS} specific questions to answer by searching the web. Together they should
  cover the goal without overlapping. Put them in the order they should be researched.
  Each question asks one thing, in under 20 words. Leave out side topics the person
  didn't ask about.

Build the person's answers into the questions. Plan only; don't answer the questions yourself.
If the person asks for changes, return the full updated plan.`;

const PLAN_SCHEMA: ReplySchema = {
  name: "research_plan",
  schema: {
    type: "object",
    properties: {
      goal: { type: "string" },
      questions: { type: "array", items: { type: "string" } },
    },
    required: ["goal", "questions"],
    additionalProperties: false,
  },
};

export function parsePlan(json: string): Plan {
  const { goal, questions } = JSON.parse(json) as { goal?: unknown; questions?: unknown };
  if (typeof goal !== "string" || !goal.trim()) {
    throw new Error("goal must be a non-empty string");
  }
  if (!Array.isArray(questions) || !questions.every((q) => typeof q === "string" && q.trim())) {
    throw new Error("questions must be a list of non-empty strings");
  }
  const { PLAN_MIN_QUESTIONS: min, PLAN_MAX_QUESTIONS: max } = config;
  if (questions.length < min || questions.length > max) {
    throw new Error(`expected ${min} to ${max} questions, got ${questions.length}`);
  }
  return { goal, questions };
}

// This is how context moves between stages: we write it into a message.
export function describeRequest(request: string, clarifications: Clarification[]): string {
  const answers = clarifications.map((c) => `Q: ${c.question}\nA: ${c.answer}`).join("\n\n");
  const today = new Date().toDateString(); // the model can't know the date unless we say it
  return `Today's date: ${today}\n\nResearch request: ${request}\n\nClarifying questions:\n\n${answers}`;
}

// The whole stage: write a plan, then revise it until the user approves.
export async function makePlan(request: string, clarifications: Clarification[]): Promise<Plan> {
  const messages: Message[] = [
    { role: "system", content: INSTRUCTIONS },
    { role: "user", content: describeRequest(request, clarifications) },
  ];

  while (true) {
    const plan = await chatChecked(messages, parsePlan, PLAN_SCHEMA);

    print(`\nGoal: ${plan.goal}\n`);
    plan.questions.forEach((question, i) => print(`  ${i + 1}. ${question}`));

    const feedback = await askUser("\nPress Enter to approve, or say what to change:\n> ");
    if (!feedback) return plan;

    // Keep the old plan in the conversation, so "drop number 2" makes sense to the model.
    messages.push(
      { role: "assistant", content: JSON.stringify(plan) },
      { role: "user", content: feedback },
    );
  }
}
