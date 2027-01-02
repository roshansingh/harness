// Talking to the person at the keyboard. This is the program's output, so it isn't a log.
import { createInterface } from "node:readline/promises";

// Show the user something.
export function print(text: string): void {
  process.stdout.write(`${text}\n`);
}

// Ask a question and wait for the answer. Tests pass in their own input and output.
export async function askUser(question: string, { input, output } = { input: process.stdin as NodeJS.ReadableStream, output: process.stdout as NodeJS.WritableStream }): Promise<string> {
  const terminal = createInterface({ input, output });
  // While a question is open, the terminal keeps Ctrl-C to itself. Pass it on, so the program can stop.
  terminal.on("SIGINT", () => process.kill(process.pid, "SIGINT"));

  // Ctrl-D closes the input. No answer can come after that, so don't wait for one.
  const closed = new Promise<never>((_resolve, reject) => {
    terminal.once("close", () => reject(new Error("Stopped: the input ended before the question was answered")));
  });
  try {
    return (await Promise.race([terminal.question(question), closed])).trim();
  } finally {
    terminal.close();
  }
}
