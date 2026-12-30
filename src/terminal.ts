// Ask the person at the keyboard something and wait for their answer.
import { createInterface } from "node:readline/promises";

export async function askUser(question: string): Promise<string> {
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await terminal.question(question);
  terminal.close();
  return answer.trim();
}
