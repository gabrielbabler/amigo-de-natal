import { LangfuseSpanProcessor } from "@langfuse/otel";
import {
  propagateAttributes,
  setLangfuseTracerProvider,
  startObservation,
} from "@langfuse/tracing";
import { BasicTracerProvider } from "@opentelemetry/sdk-trace-base";

declare global {
  var __langfuseProcessor: LangfuseSpanProcessor | null | undefined;
}

function initLangfuse(): LangfuseSpanProcessor | null {
  if (globalThis.__langfuseProcessor !== undefined) {
    return globalThis.__langfuseProcessor;
  }

  const publicKey = process.env.LANGFUSE_PUBLIC_KEY?.trim();
  const secretKey = process.env.LANGFUSE_SECRET_KEY?.trim();

  if (!publicKey || !secretKey) {
    globalThis.__langfuseProcessor = null;
    return null;
  }

  const baseUrl =
    process.env.LANGFUSE_BASEURL?.trim() ||
    process.env.LANGFUSE_HOST?.trim() ||
    "https://us.cloud.langfuse.com";

  const processor = new LangfuseSpanProcessor({
    publicKey,
    secretKey,
    baseUrl,
  });

  const provider = new BasicTracerProvider({
    spanProcessors: [processor],
  });
  setLangfuseTracerProvider(provider);

  globalThis.__langfuseProcessor = processor;
  return processor;
}

export function isLangfuseEnabled(): boolean {
  return initLangfuse() !== null;
}

export async function flushLangfuse(): Promise<void> {
  const processor = initLangfuse();
  if (!processor) return;
  try {
    await processor.forceFlush();
  } catch {
    // Observability must never break reveal responses.
  }
}

export { propagateAttributes, startObservation };
