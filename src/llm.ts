// The only file that talks to the model. Everything else in the harness calls chat().
import { config } from "./config.ts";
import { createLogger } from "./logger.ts";
import { recordModelCall } from "./record.ts";
import type { Tool } from "./tools.ts";

const log = createLogger("llm");

// A conversation is just an array of these.
//   system:    instructions from us, the developer
//   user:      what the person said
//   assistant: what the model said earlier, including any tools it asked for
//   tool:      the result of one tool call
export type Message =
  | { role: "system" | "user"; content: string }
  | AssistantMessage
  | { role: "tool"; tool_call_id: string; content: string };

export type AssistantMessage = {
  role: "assistant";
  content: string;
  tool_calls?: ToolCall[];
  reasoning_details?: unknown; // the model's private notes; we only hand them back unchanged
};

// The model asking us to run something. It can't run anything itself.
export type ToolCall = {
  id: string; // the result must carry the same id, so the model can match them up
  type: "function";
  function: { name: string; arguments: string }; // arguments is JSON text
};

// A JSON Schema describing the exact shape of reply we want.
export type ReplySchema = { name: string; schema: object };

export type ChatOptions = {
  replySchema?: ReplySchema; // makes content JSON text in this shape
  tools?: Tool[]; // tools the model may ask for
  mustAnswer?: boolean; // true: no more tool calls, reply with text
};

// The parts of OpenRouter's response that we use.
type ApiResponse = {
  error?: { message: string };
  choices?: {
    message: { content: string | null; tool_calls?: ToolCall[]; reasoning_details?: unknown };
    finish_reason: string;
  }[];
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    cost?: number;
    prompt_tokens_details?: { cached_tokens?: number };
  };
};

// Send the whole conversation, get back the model's next message.
export async function chat(messages: Message[], options: ChatOptions = {}): Promise<AssistantMessage> {
  const { replySchema, tools, mustAnswer } = options;

  const body = {
    model: config.MODEL,
    messages,
    max_tokens: config.MAX_REPLY_TOKENS, // caps the length of the reply, and so its cost
    ...(replySchema && {
      response_format: { type: "json_schema", json_schema: { ...replySchema, strict: true } },
      // Only use a provider that supports response_format, rather than one that ignores it.
      provider: { require_parameters: true },
    }),
    ...(tools && {
      // Send each tool's description, but not its run function. That stays with us.
      tools: tools.map(({ name, description, parameters }) => ({
        type: "function",
        function: { name, description, parameters },
      })),
      tool_choice: mustAnswer ? "none" : "auto",
      // A tool loop resends the same history every turn. Caching makes the repeated part cheap.
      // Claude needs this line to turn it on. DeepSeek and most others do it by themselves.
      cache_control: { type: "ephemeral" },
    }),
  };
  const data = await recordModelCall(body, (signal) => post(body, signal));

  const choice = data.choices?.[0];
  const { content, tool_calls, reasoning_details } = choice?.message ?? {};
  if (!choice || (!content && !tool_calls?.length)) {
    throw new Error(`The model returned nothing (finish_reason: ${choice?.finish_reason})`);
  }

  // "stop": finished. "tool_calls": wants us to run tools. "length": cut off by max_tokens.
  const usage = data.usage;
  log.info("model replied", {
    messages: messages.length,
    tokens_in: usage?.prompt_tokens,
    cached: usage?.prompt_tokens_details?.cached_tokens ?? 0,
    tokens_out: usage?.completion_tokens,
    cost: `$${usage?.cost?.toFixed(4)}`,
    finish: choice.finish_reason,
  });

  return {
    role: "assistant",
    content: content ?? "",
    ...(tool_calls?.length && { tool_calls }),
    ...(reasoning_details !== undefined && { reasoning_details }),
  };
}

// One HTTP request. Tries again if the server is busy, so a blip doesn't end a long run.
async function post(body: object, signal?: AbortSignal): Promise<ApiResponse> {
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(config.OPENROUTER_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.OPENROUTER_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal, // cancels the call when you press Ctrl-C
    });

    if (response.ok) {
      const data = (await response.json()) as ApiResponse;
      // OpenRouter can report a failure inside a 200 response, so check for that too.
      if (data.error) throw new Error(`OpenRouter error: ${data.error.message}`);
      return data;
    }

    // 429 means "slow down" and 5xx means "our fault". Anything else won't fix itself.
    const canRetry = response.status === 429 || response.status >= 500;
    if (!canRetry || attempt === config.LLM_MAX_ATTEMPTS) {
      throw new Error(`OpenRouter returned ${response.status}: ${await response.text()}`);
    }
    const wait = attempt * config.LLM_RETRY_SECONDS;
    log.warn("OpenRouter is busy, trying again", { status: response.status, wait_seconds: wait });
    await new Promise((resolve) => setTimeout(resolve, wait * 1000));
    signal?.throwIfAborted();
  }
}
