// What the agent can do in the outside world. A tool has two halves:
//   1. a description, which is all the model ever sees
//   2. a function, which is ordinary code that we run
// Both tools use Keenable (https://docs.keenable.ai), which has its own index of the web.
import { config } from "./config.ts";
import { createLogger } from "./logger.ts";

const log = createLogger("tools");

export type Tool = {
  name: string;
  description: string;
  parameters: object; // a JSON Schema for the arguments
  run: (args: Record<string, unknown>) => Promise<string>; // the result is text for the model
};

// --- search ---

type SearchResponse = {
  results: { title: string; url: string; snippet?: string; published_at?: string }[];
};

const search: Tool = {
  name: "search",
  description:
    `Search the web. Returns up to ${config.SEARCH_MAX_RESULTS} results, each with a title, URL, and excerpt. ` +
    "Excerpts are incomplete, so use read_page on a result before relying on it.",
  parameters: {
    type: "object",
    properties: {
      query: { type: "string", description: "What to search for, as specific as possible" },
    },
    required: ["query"],
    additionalProperties: false,
  },

  async run(args) {
    const { results } = await callKeenable<SearchResponse>("search", {
      query: requireString(args, "query"),
      max_results: config.SEARCH_MAX_RESULTS,
      snippet_max_length: config.SEARCH_SNIPPET_CHARS,
    });
    if (results.length === 0) return "No results. Try a different search.";

    // We keep only what helps the model choose a page.
    return results
      .map((r, i) => {
        const date = r.published_at ? ` (${r.published_at.slice(0, 10)})` : "";
        const snippet = (r.snippet ?? "").replace(/\s+/g, " ");
        return `${i + 1}. ${r.title}${date}\n${r.url}\n${snippet}`;
      })
      .join("\n\n");
  },
};

// --- read_page ---

type FetchResponse = {
  results: {
    title?: string;
    content?: string;
    published_at?: string;
    error?: { message: string };
  }[];
};

const readPage: Tool = {
  name: "read_page",
  description:
    "Read the text of one web page or PDF. Long pages are cut off. " +
    "Can't read pages that need a login or payment.",
  parameters: {
    type: "object",
    properties: {
      url: { type: "string", description: "The full URL, usually from a search result" },
    },
    required: ["url"],
    additionalProperties: false,
  },

  async run(args) {
    // Keenable opens the page, not this computer, so it can't reach our private network.
    const { results } = await callKeenable<FetchResponse>("fetch", {
      urls: [requireString(args, "url")],
      retrieval: { max_age_hours: config.PAGE_MAX_AGE_HOURS },
    });

    const page = results[0];
    if (page?.error) throw new Error(page.error.message);

    // Pages come back as markdown. Image links use up space and tell the model nothing.
    const text = (page?.content ?? "").replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/\[\s*\]\([^)]*\)/g, "").trim();
    if (!text) throw new Error("The page has no readable text");

    const header = [
      page?.title && `Title: ${page.title}`,
      page?.published_at && `Published: ${page.published_at.slice(0, 10)}`,
    ].filter(Boolean);
    // Say when a page was cut, so the model doesn't think it has read everything.
    const footer = text.length > config.PAGE_MAX_CHARS ? [`[Cut off after ${config.PAGE_MAX_CHARS} characters]`] : [];
    return [...header, text.slice(0, config.PAGE_MAX_CHARS), ...footer].join("\n\n");
  },
};

// --- Keenable ---

// Works without a key, up to an hourly limit. KEENABLE_API_KEY removes that limit.
async function callKeenable<T>(endpoint: "search" | "fetch", body: object): Promise<T> {
  const apiKey = config.KEENABLE_API_KEY;
  const url = `${config.KEENABLE_URL}/${endpoint}${apiKey ? "" : "/public"}`;
  const auth: Record<string, string> = apiKey
    ? { "X-API-Key": apiKey }
    : { "X-Keenable-Title": "research-agent" }; // calls without a key must name the app

  for (let attempt = 1; ; attempt++) {
    const response = await fetch(url, {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(config.TOOL_TIMEOUT_MS),
    });
    if (response.ok) return (await response.json()) as T;

    // 429 means we're going too fast. Wait if it's short, but don't sit out an hourly limit.
    const wait = Number(response.headers.get("retry-after")) || attempt;
    if (response.status === 429 && attempt < config.TOOL_MAX_ATTEMPTS && wait <= config.TOOL_MAX_WAIT_SECONDS) {
      log.warn("Keenable asked us to slow down", { wait_seconds: wait });
      await new Promise((resolve) => setTimeout(resolve, wait * 1000));
      continue;
    }

    const problem = (await response.json().catch(() => ({}))) as { message?: string };
    throw new Error(`Keenable returned ${response.status}: ${problem.message ?? "no details"}`);
  }
}

// --- running tools ---

export const TOOLS: Tool[] = [search, readPage];

// The model asks for a tool by name, with its arguments as JSON text. We look it up and run it.
// Errors come back as text rather than being thrown, so the model can read them and adapt.
export async function runTool(name: string, argsJson: string): Promise<string> {
  try {
    const tool = TOOLS.find((t) => t.name === name);
    if (!tool) throw new Error(`There is no tool called "${name}"`);
    return await tool.run(JSON.parse(argsJson));
  } catch (error) {
    return `Error: ${error instanceof Error ? error.message : String(error)}`;
  }
}

function requireString(args: Record<string, unknown>, key: string): string {
  const value = args?.[key];
  if (typeof value !== "string" || !value.trim()) throw new Error(`"${key}" must be a non-empty string`);
  return value;
}
