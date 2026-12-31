// Ask the model for something, check the reply in code, and let the model fix its mistakes.
import { config } from "./config.ts";
import { chat, type Message, type ReplySchema } from "./llm.ts";
import { createLogger } from "./logger.ts";

const log = createLogger("check");

// `check` turns the reply into a value, and throws if it breaks one of our rules.
export async function chatChecked<T>(
  messages: Message[],
  check: (reply: string) => T,
  replySchema?: ReplySchema, // only needed when we want JSON back
): Promise<T> {
  const attemptMessages = [...messages]; // a copy, so failed attempts don't reach the caller

  for (let attempt = 1; attempt <= config.CHECK_MAX_ATTEMPTS; attempt++) {
    const reply = await chat(attemptMessages, { replySchema });
    try {
      return check(reply.content);
    } catch (error) {
      // Show the model its own reply and what was wrong with it, then try again.
      const problem = error instanceof Error ? error.message : String(error);
      log.warn("reply rejected", { attempt, problem });
      attemptMessages.push(reply, {
        role: "user",
        content: `That reply was invalid: ${problem}. Try again.`,
      });
    }
  }
  throw new Error(`No valid reply after ${config.CHECK_MAX_ATTEMPTS} attempts`);
}
