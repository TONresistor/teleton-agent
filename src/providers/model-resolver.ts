import { estimateContextTokens, estimateMessageTokens } from "@earendil-works/pi-ai/utils/estimate";
import {
  getModel,
  hasApi,
  getEnvApiKey,
  normalizeContext,
  type Context,
  type Model,
  type Api,
} from "@earendil-works/pi-ai/compat";
import { getProviderMetadata, type SupportedProvider } from "../config/providers.js";
import { createLogger } from "../utils/logger.js";
import { fetchWithTimeout } from "../utils/fetch.js";
import { getGrokBuildCliVersion } from "./grok-build-credentials.js";
import { assertModelAvailable } from "../config/model-catalog.js";
import { ADDITIONAL_MODELS } from "./additional-models.js";

const log = createLogger("LLM");

const modelCache = new Map<string, Model<Api>>();

export function isCustomOpenRouterModel(model: Model<Api>): boolean {
  return (
    model.provider === "openrouter" &&
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- user-entered IDs are not catalog literal unions
    !getModel("openrouter", model.id as any) &&
    !ADDITIONAL_MODELS[`openrouter:${model.id}`]
  );
}

function createCustomOpenRouterModel(modelId: string): Model<"openai-completions"> {
  return {
    id: modelId,
    name: modelId,
    api: "openai-completions",
    provider: "openrouter",
    baseUrl: "https://openrouter.ai/api/v1",
    reasoning: false,
    input: ["text"],
    // Unknown metadata: these are local budgeting defaults, not provider specifications.
    contextWindow: 128000,
    maxTokens: 4096,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    compat: {
      supportsStore: false,
      supportsDeveloperRole: false,
      supportsReasoningEffort: false,
      supportsStrictMode: false,
      maxTokensField: "max_tokens",
    },
  };
}

const GOCOON_MODELS: Record<string, Model<"openai-completions">> = {};

function clearProviderModels(provider: SupportedProvider): void {
  for (const key of modelCache.keys()) {
    if (key.startsWith(`${provider}:`)) modelCache.delete(key);
  }
}

function createGrokBuildModel(modelId: string): Model<"openai-responses"> {
  return {
    id: modelId,
    name: modelId.replace("grok-", "Grok "),
    api: "openai-responses",
    provider: "xai",
    baseUrl: "https://cli-chat-proxy.grok.com/v1",
    headers: {
      "X-XAI-Token-Auth": "xai-grok-cli",
      "x-grok-model-override": modelId,
      "x-grok-client-version": getGrokBuildCliVersion(),
    },
    reasoning: false,
    input: ["text", "image"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 500_000,
    maxTokens: 128_000,
    compat: {
      supportsLongCacheRetention: false,
    },
  };
}

/** Register models discovered from a running gocoon-runner (native OpenAI-compatible API). */
export async function registerGocoonModels(httpPort: number): Promise<string[]> {
  for (const key of Object.keys(GOCOON_MODELS)) delete GOCOON_MODELS[key];
  clearProviderModels("gocoon");
  try {
    const res = await fetchWithTimeout(`http://localhost:${httpPort}/v1/models`, {
      timeoutMs: 3000,
    });
    if (!res.ok) return [];
    const body = (await res.json()) as {
      data?: { id?: string; name?: string }[];
      models?: { id?: string; name?: string }[];
    };
    const models = body.data || body.models || [];
    if (!Array.isArray(models)) return [];
    const ids: string[] = [];
    for (const m of models) {
      const id = m.id || m.name || String(m);
      GOCOON_MODELS[id] = {
        id,
        name: id,
        api: "openai-completions",
        provider: "gocoon",
        baseUrl: `http://localhost:${httpPort}/v1`,
        reasoning: false,
        input: ["text"],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: 128000,
        maxTokens: 4096,
        compat: {
          supportsStore: false,
          supportsDeveloperRole: false,
          supportsReasoningEffort: false,
          supportsStrictMode: false,
          maxTokensField: "max_tokens",
        },
      };
      ids.push(id);
    }
    return ids;
  } catch (error) {
    if (error instanceof Error && error.name === "TimeoutError") {
      log.warn({ port: httpPort }, "gocoon /v1/models timed out after 3s, returning empty list");
    }
    return [];
  }
}

const LOCAL_ENDPOINTS = new Map<string, Record<string, Model<"openai-completions">>>();
let defaultLocalModel: string | undefined;
const LOCAL_MODELS: Record<string, Model<"openai-completions">> = {};

/** Register models discovered from a local OpenAI-compatible server */
export async function registerLocalModels(baseUrl: string, makeDefault = true): Promise<string[]> {
  const discovered: Record<string, Model<"openai-completions">> = {};
  LOCAL_ENDPOINTS.delete(baseUrl.replace(/\/+$/, ""));
  clearProviderModels("local");
  if (makeDefault) {
    for (const key of Object.keys(LOCAL_MODELS)) delete LOCAL_MODELS[key];
    defaultLocalModel = undefined;
  }
  try {
    const parsed = new URL(baseUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      log.warn(`Local LLM base_url must use http or https (got ${parsed.protocol})`);
      return [];
    }
    const url = baseUrl.replace(/\/+$/, "");
    const res = await fetchWithTimeout(`${url}/models`, { timeoutMs: 10_000 });
    if (!res.ok) return [];
    const body = (await res.json()) as {
      data?: { id?: string; name?: string }[];
      models?: { id?: string; name?: string }[];
    };
    const rawModels = body.data || body.models || [];
    if (!Array.isArray(rawModels)) return [];
    const models = rawModels.slice(0, 500);
    const ids: string[] = [];
    for (const m of models) {
      const id = m.id || m.name || String(m);
      discovered[id] = {
        id,
        name: id,
        api: "openai-completions",
        provider: "local",
        baseUrl: url,
        reasoning: false,
        input: ["text"],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: 128000,
        maxTokens: 4096,
        compat: {
          supportsStore: false,
          supportsDeveloperRole: false,
          supportsReasoningEffort: false,
          supportsStrictMode: false,
          maxTokensField: "max_tokens",
        },
      };
      ids.push(id);
    }
    LOCAL_ENDPOINTS.set(url, discovered);
    clearProviderModels("local");
    if (makeDefault) {
      for (const key of Object.keys(LOCAL_MODELS)) delete LOCAL_MODELS[key];
      Object.assign(LOCAL_MODELS, discovered);
      defaultLocalModel = ids[0];
    }
    return ids;
  } catch {
    return [];
  }
}

/**
 * Provider-scoped compatibility aliases for model IDs removed from the curated
 * catalog or retired upstream. Existing config files remain untouched; the
 * runtime resolves them to the supported replacement and logs the migration.
 */
const LEGACY_MODEL_ALIASES: Partial<Record<SupportedProvider, Readonly<Record<string, string>>>> = {
  codex: {
    "gpt-5.3-codex": "gpt-5.6-terra",
    "gpt-5.5": "gpt-5.6-terra",
    "gpt-5.3-codex-spark": "gpt-6-luna",
    "gpt-5.1-codex-mini": "gpt-6-luna",
    "gpt-5.4": "gpt-5.6-terra",
    "gpt-5.4-mini": "gpt-6-luna",
  },
  "grok-build": {
    "grok-build": "grok-4.6",
  },
  google: {
    "gemini-3.1-flash-lite-preview": "gemini-3.1-flash-lite",
    "gemini-2.5-pro": "gemini-3.1-pro-preview",
    "gemini-2.5-flash": "gemini-3.6-flash",
    "gemini-2.5-flash-lite": "gemini-3.5-flash-lite",
    "gemini-2.0-flash": "gemini-3.6-flash",
    "gemini-2.0-flash-lite": "gemini-3.1-flash-lite",
  },
  xai: {
    "grok-4.20-0309-reasoning": "grok-4.5",
    "grok-4.20-0309-non-reasoning": "grok-4.3",
    "grok-4-1-fast-reasoning": "grok-4.3",
    "grok-4-1-fast-non-reasoning": "grok-4.3",
    "grok-3": "grok-4.3",
    "grok-3-mini-fast": "grok-4.3",
  },
  groq: {
    "meta-llama/llama-4-maverick-17b-128e-instruct": "openai/gpt-oss-120b",
    "meta-llama/llama-4-scout-17b-16e-instruct": "openai/gpt-oss-120b",
    "qwen/qwen3-32b": "openai/gpt-oss-120b",
    "llama-3.3-70b-versatile": "openai/gpt-oss-120b",
    "llama-3.1-8b-instant": "openai/gpt-oss-20b",
  },
  openrouter: {
    "nvidia/nemotron-nano-9b-v2": "google/gemma-4-31b-it:free",
    "nvidia/nemotron-nano-9b-v2:free": "google/gemma-4-31b-it:free",
    "qwen/qwen3.8-27b:free": "google/gemma-4-31b-it:free",
  },
  moonshot: {
    "kimi-k2.5": "kimi-for-coding",
    k2p6: "kimi-for-coding",
    "kimi-k2-thinking": "kimi-for-coding",
  },
  mistral: {
    "mistral-medium-3.5": "mistral-medium-latest",
    "devstral-2512": "mistral-medium-latest",
    "devstral-small-2507": "mistral-medium-latest",
  },
  cerebras: {
    "qwen-3-235b-a22b-instruct-2507": "gpt-oss-120b",
    "qwen-3-32b": "gpt-oss-120b",
    "llama3.1-8b": "qwen-3.8-27b",
    "gemma-4-31b": "qwen-3.8-27b",
    "zai-glm-4.7": "gpt-oss-120b",
  },
};

const warnedModelAliases = new Set<string>();

function resolveLegacyModelAlias(provider: SupportedProvider, modelId: string): string {
  const replacement = LEGACY_MODEL_ALIASES[provider]?.[modelId];
  if (!replacement) return modelId;

  const warningKey = `${provider}:${modelId}`;
  if (!warnedModelAliases.has(warningKey)) {
    warnedModelAliases.add(warningKey);
    log.warn(
      `Configured model ${provider}/${modelId} is deprecated or unsupported; using ${replacement}`
    );
  }

  return replacement;
}

export function getProviderModel(
  provider: SupportedProvider,
  modelId: string,
  baseUrl?: string
): Model<Api> {
  if (provider === "openrouter") {
    modelId = modelId.trim();
    if (!modelId || modelId === "__custom__") throw new Error("Enter an OpenRouter model ID");
  }
  modelId = resolveLegacyModelAlias(provider, modelId);
  assertModelAvailable(provider, modelId);

  const endpoint = baseUrl?.replace(/\/+$/, "");
  const cacheKey = `${provider}:${modelId}${endpoint ? `:${endpoint}` : ""}`;
  const cached = modelCache.get(cacheKey);
  if (cached) return cached;

  const meta = getProviderMetadata(provider);

  if (meta.piAiProvider === "grok-build") {
    const supportedModelIds = ["grok-4.7", "grok-4.6", "grok-4.5"];
    if (!supportedModelIds.includes(modelId)) {
      throw new Error(`Grok Build model "${modelId}" is not supported`);
    }
    const grokBuildModel = createGrokBuildModel(modelId);
    modelCache.set(cacheKey, grokBuildModel);
    return grokBuildModel;
  }

  if (meta.piAiProvider === "gocoon") {
    const model = GOCOON_MODELS[modelId];
    if (model) {
      modelCache.set(cacheKey, model);
      return model;
    }
    throw new Error(`Model "${modelId}" is not served by the configured gocoon endpoint`);
  }

  if (meta.piAiProvider === "local") {
    const model = endpoint ? LOCAL_ENDPOINTS.get(endpoint)?.[modelId] : LOCAL_MODELS[modelId];
    if (model) {
      modelCache.set(cacheKey, model);
      return model;
    }
    throw new Error(`Model "${modelId}" is not served by the configured local endpoint`);
  }

  try {
    const model =
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- public catalog uses literal unions
      getModel(meta.piAiProvider as any, modelId as any) ??
      ADDITIONAL_MODELS[`${provider}:${modelId}`] ??
      (provider === "openrouter" ? createCustomOpenRouterModel(modelId) : undefined);
    if (!model) {
      throw new Error(`getModel returned undefined for ${provider}/${modelId}`);
    }
    const target = endpoint ? { ...model, baseUrl: endpoint } : model;
    modelCache.set(cacheKey, target);
    return target;
  } catch (error) {
    throw new Error(`Could not resolve configured model ${provider}/${modelId}`, { cause: error });
  }
}

export function getUtilityModel(
  provider: SupportedProvider,
  overrideModel?: string,
  baseUrl?: string
): Model<Api> {
  const meta = getProviderMetadata(provider);
  const requested = overrideModel || meta.utilityModel;
  const modelId =
    provider === "local" && requested === "auto"
      ? baseUrl
        ? (Object.keys(LOCAL_ENDPOINTS.get(baseUrl.replace(/\/+$/, "")) ?? {})[0] ?? requested)
        : (defaultLocalModel ?? requested)
      : requested;
  return getProviderModel(provider, modelId, baseUrl);
}

/** Conservative estimate; measured prefix usage already includes the system and tools. */
export function getOutputTokenBudget(
  model: Model<Api>,
  context: Context,
  requested: number,
  apiKey?: string
): number {
  if (!Number.isFinite(requested) || requested < 1)
    throw new Error("Output token budget must be positive");
  // Both Responses adapters clamp max_output_tokens to 16 when they send it.
  const responsesKey =
    model.api === "openai-responses"
      ? apiKey?.trim()
        ? apiKey
        : getEnvApiKey(model.provider)
      : undefined;
  const chatGptSignIn =
    model.provider === "openai" &&
    model.baseUrl === "https://api.openai.com/v1" &&
    responsesKey !== undefined &&
    !responsesKey.startsWith("sk-");
  const minimum =
    (hasApi(model, "openai-responses") || hasApi(model, "openai-codex-responses")) &&
    model.compat?.supportsMaxOutputTokens !== false &&
    !chatGptSignIn
      ? 16
      : 1;
  if (requested < minimum)
    throw new Error(`Output token budget must be at least ${minimum} tokens for OpenAI Responses`);
  const transcript = normalizeContext(context);
  // Current schemas may differ from those covered by a previous usage measurement.
  const staticTokens = transcript.messages.reduce(
    (sum, message) => sum + estimateMessageTokens(message),
    0
  );
  const estimationTranscript = {
    messages: transcript.messages.map((message) =>
      message.role === "assistant" &&
      "contextUsageInvalidated" in message &&
      message.contextUsageInvalidated === true
        ? {
            ...message,
            usage: {
              ...message.usage,
              input: 0,
              output: 0,
              cacheRead: 0,
              cacheWrite: 0,
              totalTokens: 0,
            },
          }
        : message
    ),
  };
  const contextTokens = Math.max(
    estimateContextTokens(estimationTranscript.messages).tokens,
    staticTokens
  );
  const available =
    model.contextWindow > 0 ? model.contextWindow - contextTokens - 4096 : model.maxTokens;
  const budget = Math.max(0, Math.floor(Math.min(requested, model.maxTokens, available)));
  return budget < minimum ? 0 : budget;
}
