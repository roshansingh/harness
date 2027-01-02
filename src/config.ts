// Loads the settings from .env and checks them, so a mistake stops the program at the start
// rather than halfway through a paid run. Nothing else in the harness reads process.env.
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { MAX_SENTENCE_CHARS } from "./sentences.ts";

// Values in .env are always text. This turns "12" into 12 and checks it's a whole number.
const wholeNumber = (min: number, max = Number.MAX_SAFE_INTEGER) => {
  const notWhole = { error: "must be a whole number, such as 10" };
  return z.coerce
    .number<string>(notWhole)
    .int(notWhole)
    .min(min, { error: `must be at least ${min}` })
    .max(max, { error: `must be at most ${max}` });
};

// There are no defaults here on purpose: .env is the only place where values are set.
const ConfigSchema = z
  .object({
    // Model
    OPENROUTER_API_KEY: z.string(),
    OPENROUTER_URL: z.url(),
    MODEL: z.string(),
    MAX_REPLY_TOKENS: wholeNumber(1),
    LLM_MAX_ATTEMPTS: wholeNumber(1),
    LLM_RETRY_SECONDS: wholeNumber(0),
    CHECK_MAX_ATTEMPTS: wholeNumber(1),

    // Stages
    CLARIFY_MIN_QUESTIONS: wholeNumber(1),
    CLARIFY_MAX_QUESTIONS: wholeNumber(1),
    PLAN_MIN_QUESTIONS: wholeNumber(1),
    PLAN_MAX_QUESTIONS: wholeNumber(1),
    MAX_TURNS: wholeNumber(4), // searching, reading, saving quotes and writing up take one each
    REPORTS_DIR: z.string(),

    // Search and page reading. The upper limits are Keenable's.
    KEENABLE_API_KEY: z.string().optional(),
    KEENABLE_URL: z.url(),
    SEARCH_MAX_RESULTS: wholeNumber(1, 50),
    SEARCH_SNIPPET_CHARS: wholeNumber(180, 10_000),
    PAGE_MAX_CHARS: wholeNumber(1000, 50_000),
    PAGE_MAX_AGE_HOURS: wholeNumber(0),
    QUOTE_MAX_CHARS: wholeNumber(MAX_SENTENCE_CHARS), // so any single sentence can be quoted
    TOOL_TIMEOUT_MS: wholeNumber(1),
    TOOL_MAX_ATTEMPTS: wholeNumber(1),
    TOOL_MAX_WAIT_SECONDS: wholeNumber(0),

    // Database and run viewer
    DATABASE_URL: z.url(),
    UI_PORT: wholeNumber(1, 65_535),

    // Tracing. Without the keys, it's off.
    LANGFUSE_PUBLIC_KEY: z.string().optional(),
    LANGFUSE_SECRET_KEY: z.string().optional(),
    LANGFUSE_BASE_URL: z.url(),

    // Logging
    LOG_LEVEL: z.enum(["debug", "info", "warn", "error", "silent"]),
  })
  .refine((c) => c.CLARIFY_MIN_QUESTIONS <= c.CLARIFY_MAX_QUESTIONS, {
    path: ["CLARIFY_MIN_QUESTIONS"],
    error: "must not be more than CLARIFY_MAX_QUESTIONS",
  })
  .refine((c) => c.PLAN_MIN_QUESTIONS <= c.PLAN_MAX_QUESTIONS, {
    path: ["PLAN_MIN_QUESTIONS"],
    error: "must not be more than PLAN_MAX_QUESTIONS",
  })
  .refine((c) => !c.LANGFUSE_PUBLIC_KEY === !c.LANGFUSE_SECRET_KEY, {
    path: ["LANGFUSE_PUBLIC_KEY"],
    error: "must be set together with LANGFUSE_SECRET_KEY, or leave both empty",
  });

export type Config = Readonly<z.infer<typeof ConfigSchema>>;

export function parseConfig(env: Record<string, string | undefined>): Config {
  // "KEY=" with nothing after it means not set. Otherwise an empty number would become 0.
  const filledIn = Object.fromEntries(Object.entries(env).filter(([, value]) => value?.trim()));

  const result = ConfigSchema.safeParse(filledIn);
  if (result.success) return Object.freeze(result.data);

  // Report every problem at once, by name. Never print the values: some are secret.
  const problems = result.error.issues.map((issue) => {
    const name = String(issue.path[0]);
    return `  - ${name}: ${name in filledIn ? issue.message : "is missing"}`;
  });
  throw new Error(`Please fix these settings in .env (see .env.sample):\n${problems.join("\n")}`);
}

function loadConfig(): Config {
  try {
    // Values already set in the shell win, so `MODEL=... npm start` works for a single run.
    process.loadEnvFile(fileURLToPath(new URL("../.env", import.meta.url)));
  } catch (error) {
    // No .env file is fine if the settings come from the shell. If not, the check below says so.
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  return parseConfig(process.env);
}

export const config = loadConfig();
