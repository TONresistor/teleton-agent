import { createRetryAfterTracker } from "../utils/fetch.js";
import {
  hasApi,
  type Api,
  type AssistantMessage,
  type Context,
  type Model,
  type ProviderStreamOptions,
  type Tool,
} from "@earendil-works/pi-ai/compat";
import type { AgentConfig } from "../config/schema.js";
import type { SupportedProvider } from "../config/providers.js";
import { getCodexApiKey } from "../providers/codex-credentials.js";
import { getGrokBuildApiKey } from "../providers/grok-build-credentials.js";
import {
  getProviderModel,
  getOutputTokenBudget,
  isCustomOpenRouterModel,
} from "../providers/model-resolver.js";
import { createOpenRouterUsageTracker } from "../providers/openrouter-usage.js";
import { prepareTelegramTools } from "./telegram-tool-guidance.js";
import {
  modelSupportsTemperature,
  getReasoningOptions,
  getCacheRetention,
  getProviderPayloadOptions,
} from "../providers/generation-options.js";
import { sanitizeToolsForGemini } from "./schema-sanitizer.js";

export interface ModelRequestOptions {
  systemPrompt?: string;
  context: Context;
  sessionId?: string;
  maxTokens?: number;
  temperature?: number;
  tools?: Tool[];
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface PreparedModelRequest {
  provider: SupportedProvider;
  model: Model<Api>;
  context: Context;
  options: ProviderStreamOptions;
  finalizeUsage?: (message: AssistantMessage) => void;
  retryAfterMs?: () => number | undefined;
}

/** Resolve the effective API key for a provider (local/gocoon need no real key). */
export function getEffectiveApiKey(provider: string, rawKey: string): string {
  if (provider === "local") return "local";
  if (provider === "gocoon") return "gocoon";
  if (provider === "codex") return getCodexApiKey(rawKey);
  if (provider === "grok-build") return getGrokBuildApiKey();
  return rawKey;
}

export function prepareModelRequest(
  config: AgentConfig,
  request: ModelRequestOptions
): PreparedModelRequest {
  const provider = (config.provider || "anthropic") as SupportedProvider;
  const model = getProviderModel(provider, config.model, config.base_url);
  const preparedTools = prepareTelegramTools(request.tools);
  const tools =
    provider === "google" && preparedTools ? sanitizeToolsForGemini(preparedTools) : preparedTools;
  const context: Context = {
    ...request.context,
    systemPrompt: request.systemPrompt || request.context.systemPrompt || "",
    tools,
  };
  const temperature = request.temperature ?? config.temperature;
  const apiKey = getEffectiveApiKey(provider, config.api_key);
  const maxTokens = getOutputTokenBudget(
    model,
    context,
    request.maxTokens ?? config.max_tokens,
    apiKey
  );
  const reasoningOptions = getReasoningOptions(provider, model, config.reasoning_effort, maxTokens);
  const usageTracker =
    provider === "openrouter" && model.api === "openai-completions"
      ? createOpenRouterUsageTracker(isCustomOpenRouterModel(model))
      : undefined;

  const supportsCustomFetch =
    !hasApi(model, "google-generative-ai") && !hasApi(model, "google-vertex");
  const retryTracker = supportsCustomFetch
    ? createRetryAfterTracker(usageTracker?.fetch)
    : undefined;
  return {
    provider,
    model,
    context,
    finalizeUsage: usageTracker?.apply,
    retryAfterMs: retryTracker?.retryAfterMs,
    options: {
      identity: {
        userAgent: { custom: "teleton-agent" },
        attribution: {
          name: "teleton-agent",
          url: "https://github.com/TONresistor/teleton-agent",
        },
      },
      ...(retryTracker && { fetch: retryTracker.fetch }),
      maxRetries: 0,
      apiKey,
      maxTokens,
      ...(!isCustomOpenRouterModel(model) &&
        modelSupportsTemperature(provider, model) &&
        reasoningOptions.thinkingEnabled !== true && { temperature }),
      sessionId: request.sessionId,
      cacheRetention: getCacheRetention(provider),
      signal: request.signal,
      timeoutMs: request.timeoutMs,
      ...reasoningOptions,
      ...getProviderPayloadOptions(provider),
    } as ProviderStreamOptions,
  };
}
