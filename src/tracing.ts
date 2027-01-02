// Sends a copy of each run to Langfuse. Without keys in .env this does nothing, and the agent works the same.
import { LangfuseSpanProcessor } from "@langfuse/otel";
import { NodeTracerProvider } from "@opentelemetry/sdk-trace-node";
import { config } from "./config.ts";
import { describeError } from "./errors.ts";
import { createLogger } from "./logger.ts";

const log = createLogger("tracing");

export type Tracing = {
  urlOf: (traceId: string | undefined) => string | undefined; // where to see a trace in Langfuse
  stop: () => Promise<void>; // sends whatever is still waiting
};

export async function startTracing(): Promise<Tracing> {
  const { LANGFUSE_PUBLIC_KEY: publicKey, LANGFUSE_SECRET_KEY: secretKey, LANGFUSE_BASE_URL: baseUrl } = config;
  if (!publicKey || !secretKey) return { urlOf: () => undefined, stop: async () => {} };

  const provider = new NodeTracerProvider({
    spanProcessors: [new LangfuseSpanProcessor({ publicKey, secretKey, baseUrl })],
  });
  provider.register();

  const projectId = await findProject(baseUrl, publicKey, secretKey);
  return {
    urlOf: (traceId) => (traceId && projectId ? `${baseUrl}/project/${projectId}/traces/${traceId}` : undefined),
    async stop() {
      // A problem at Langfuse mustn't spoil a finished report.
      await provider.shutdown().catch((error) => log.warn("couldn't send everything to Langfuse", { error: describeError(error) }));
    },
  };
}

// Checks the keys, and gets the project ID that links need.
async function findProject(baseUrl: string, publicKey: string, secretKey: string): Promise<string | undefined> {
  try {
    const response = await fetch(`${baseUrl}/api/public/projects`, {
      headers: { Authorization: `Basic ${btoa(`${publicKey}:${secretKey}`)}` },
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new Error(`Langfuse returned ${response.status}`);
    const { data } = (await response.json()) as { data: { id: string }[] };
    return data[0]?.id;
  } catch (error) {
    log.warn("can't reach Langfuse, so this run may not appear there. Check the LANGFUSE settings in .env", { error: describeError(error) });
    return undefined;
  }
}
