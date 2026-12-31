// Talking to the person at the keyboard. This is the program's output, so it isn't a log.
import { createInterface } from "node:readline/promises";

// Show the user something.
export function print(text: string): void {
  process.stdout.write(`${text}\n`);
}

// Ask a question and wait for the answer.
export async function askUser(question: string): Promise<string> {
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await terminal.question(question);
  terminal.close();
  return answer.trim();
}
