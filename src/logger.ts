// A small logger: what the program is doing, as opposed to what the user asked to see.
// It writes to stderr, so logs stay separate from results: `npm run step6 2> log.txt`
import { config } from "./config.ts";

const LEVELS = { debug: 0, info: 1, warn: 2, error: 3, silent: 4 };
type Level = Exclude<keyof typeof LEVELS, "silent">;

// Details are logged as name=value, which is easy to read and to search.
type Details = Record<string, unknown>;

// Each file makes its own logger, so every line says where it came from.
export function createLogger(source: string) {
  const write = (level: Level) => (message: string, details: Details = {}) => {
    if (LEVELS[level] < LEVELS[config.LOG_LEVEL]) return;
    const time = new Date().toTimeString().slice(0, 8);
    const extra = Object.entries(details).map(([name, value]) => ` ${name}=${format(value)}`);
    process.stderr.write(`${time} ${level.toUpperCase().padEnd(5)} [${source}] ${message}${extra.join("")}\n`);
  };
  return { debug: write("debug"), info: write("info"), warn: write("warn"), error: write("error") };
}

// Put quotes around text with spaces or line breaks, so each entry stays on one line.
function format(value: unknown): string {
  const text = String(value);
  return /\s/.test(text) ? JSON.stringify(text) : text;
}
