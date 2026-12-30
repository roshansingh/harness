// What the agent can do in the outside world. A tool has two halves:
//   1. a description, which is all the model ever sees
//   2. a function, which is ordinary code that we run
import { htmlToText } from "./html.ts";

export type Tool = {
  name: string;
  description: string;
  parameters: object; // a JSON Schema for the arguments
  run: (args: Record<string, unknown>) => Promise<string>; // the result is text for the model
};

const TIMEOUT_MS = 15_000;
const MAX_PAGE_CHARS = 20_000; // roughly 5,000 tokens

// --- search ---

type BraveResponse = {
  web?: { results?: { title: string; url: string; description?: string; page_age?: string }[] };
};

const search: Tool = {
  name: "search",
  description:
    "Search the web. Returns up to 8 results, each with a title, URL, and short snippet. " +
    "Snippets are often incomplete, so use read_page on a result before relying on it.",
  parameters: {
    type: "object",
    properties: {
      query: { type: "string", description: "A few specific keywords, as for a search engine" },
    },
    required: ["query"],
    additionalProperties: false,
  },

  async run(args) {
    const query = requireString(args, "query");
    const apiKey = process.env.BRAVE_API_KEY;
    if (!apiKey) throw new Error("BRAVE_API_KEY is missing from .env");

    const url = new URL("https://api.search.brave.com/res/v1/web/search");
    url.searchParams.set("q", query);
    url.searchParams.set("count", "8");

    const response = await fetch(url, {
      headers: { "X-Subscription-Token": apiKey, Accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`Brave search returned ${response.status}`);

    const data = (await response.json()) as BraveResponse;
    const results = data.web?.results ?? [];
    if (results.length === 0) return "No results. Try different or fewer keywords.";

    // Brave sends back a lot of JSON. We keep only what helps the model choose a page.
    return results
      .map((r, i) => {
        const date = r.page_age ? ` (${r.page_age.slice(0, 10)})` : "";
        return `${i + 1}. ${htmlToText(r.title)}${date}\n${r.url}\n${htmlToText(r.description ?? "")}`;
      })
      .join("\n\n");
  },
};

// --- read_page ---

const readPage: Tool = {
  name: "read_page",
  description:
    "Read the text of one web page. Long pages are cut off. " +
    "Can't read PDFs, or pages that need a login or JavaScript.",
  parameters: {
    type: "object",
    properties: {
      url: { type: "string", description: "The full URL, usually from a search result" },
    },
    required: ["url"],
    additionalProperties: false,
  },

  async run(args) {
    const url = new URL(requireString(args, "url"));
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw new Error("Only http and https URLs can be read");
    }

    const response = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; research-agent/1.0)" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`The page returned ${response.status}`);

    const type = response.headers.get("content-type") ?? "";
    if (!type.includes("text/html") && !type.includes("text/plain")) {
      throw new Error(`Can't read this type of file: ${type || "unknown"}`);
    }

    const body = await response.text();
    const text = type.includes("text/html") ? htmlToText(body) : body.trim();
    if (!text) throw new Error("The page has no readable text. It may need JavaScript.");

    if (text.length <= MAX_PAGE_CHARS) return text;
    // Say that it was cut, so the model doesn't think it has read everything.
    return `${text.slice(0, MAX_PAGE_CHARS)}\n\n[Cut off: showing ${MAX_PAGE_CHARS} of ${text.length} characters]`;
  },
};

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
