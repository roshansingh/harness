// Stage 1: find out what the user really wants before researching anything.
import { chatChecked } from "./checked.ts";
import { config } from "./config.ts";
import type { Message, ReplySchema } from "./llm.ts";
import { askUser, print } from "./terminal.ts";

export type Clarification = { question: string; answer: string };

const INSTRUCTIONS = `You prepare research projects. Given a research request, write ${config.CLARIFY_MIN_QUESTIONS} to ${config.CLARIFY_MAX_QUESTIONS}
clarifying questions for the person who made it.

Only ask questions whose answers would change what gets researched, such as the purpose,
scope, location, time period, budget, or what they already know. Don't ask about anything
the request already says. Keep each question short and ask one thing at a time.`;

// The shape we want back: { "questions": ["...", "..."] }
const QUESTIONS_SCHEMA: ReplySchema = {
  name: "clarifying_questions",
  schema: {
    type: "object",
    properties: {
      questions: { type: "array", items: { type: "string" } },
    },
    required: ["questions"],
    additionalProperties: false,
  },
};

export async function writeQuestions(request: string): Promise<string[]> {
  const messages: Message[] = [
    { role: "system", content: INSTRUCTIONS },
    { role: "user", content: request },
  ];
  return chatChecked(messages, parseQuestions, QUESTIONS_SCHEMA);
}

// The schema controls the shape. Our own rules, like how many questions, are checked here.
export function parseQuestions(json: string): string[] {
  const { questions } = JSON.parse(json) as { questions?: unknown };
  if (!Array.isArray(questions) || !questions.every((q) => typeof q === "string" && q.trim())) {
    throw new Error("questions must be a list of non-empty strings");
  }
  const { CLARIFY_MIN_QUESTIONS: min, CLARIFY_MAX_QUESTIONS: max } = config;
  if (questions.length < min || questions.length > max) {
    throw new Error(`expected ${min} to ${max} questions, got ${questions.length}`);
  }
  return questions;
}

// The whole stage: the model writes the questions, the user answers them.
export async function clarify(request: string): Promise<Clarification[]> {
  const questions = await writeQuestions(request);
  const clarifications: Clarification[] = [];

  print("\nA few questions first (press Enter to skip one):");
  for (const [i, question] of questions.entries()) {
    const answer = await askUser(`\n${i + 1}. ${question}\n> `);
    clarifications.push({ question, answer: answer || "No preference" });
  }
  return clarifications;
}
