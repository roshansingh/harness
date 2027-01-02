// Talking to the person at the keyboard. This is the program's output, so it isn't a log.
import { createInterface } from "node:readline/promises";

// Show the user something.
export function print(text: string): void {
  process.stdout.write(`${text}\n`);
}

// Ask a question and wait for the answer.
export async function askUser(question: string): Promise<string> {
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  // While a question is open, the terminal keeps Ctrl-C to itself. Pass it on, so the program can stop.
  terminal.on("SIGINT", () => process.kill(process.pid, "SIGINT"));
  const answer = await terminal.question(question);
  terminal.close();
  return answer.trim();
}
