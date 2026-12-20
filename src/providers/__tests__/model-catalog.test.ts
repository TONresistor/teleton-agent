import { describe, expect, it } from "vitest";
import { getModelsForProvider } from "../../config/model-catalog.js";
import { getSupportedProviders, type SupportedProvider } from "../../config/providers.js";
import { getProviderModel, isCustomOpenRouterModel } from "../model-resolver.js";

const PROVIDERS_WITHOUT_PI_REGISTRY_MODELS = new Set<SupportedProvider>([
  "gocoon",
  "grok-build",
  "local",
]);

const LEGACY_MODEL_CASES: ReadonlyArray<
  readonly [provider: SupportedProvider, legacyId: string, replacementId: string]
> = [
  ["codex", "gpt-5.3-codex", "gpt-5.6-terra"],
  ["codex", "gpt-5.5", "gpt-5.6-terra"],
  ["codex", "gpt-5.3-codex-spark", "gpt-6-luna"],
  ["codex", "gpt-5.1-codex-mini", "gpt-6-luna"],
  ["codex", "gpt-5.4", "gpt-5.6-terra"],
  ["codex", "gpt-5.4-mini", "gpt-6-luna"],
  ["google", "gemini-3.1-flash-lite-preview", "gemini-3.1-flash-lite"],
  ["google", "gemini-2.5-pro", "gemini-3.1-pro-preview"],
  ["google", "gemini-2.5-flash", "gemini-3.6-flash"],
  ["google", "gemini-2.5-flash-lite", "gemini-3.5-flash-lite"],
  ["google", "gemini-2.0-flash", "gemini-3.6-flash"],
  ["google", "gemini-2.0-flash-lite", "gemini-3.1-flash-lite"],
  ["xai", "grok-4.20-0309-reasoning", "grok-4.5"],
  ["xai", "grok-4.20-0309-non-reasoning", "grok-4.3"],
  ["xai", "grok-4-1-fast-reasoning", "grok-4.3"],
  ["xai", "grok-4-1-fast-non-reasoning", "grok-4.3"],
  ["xai", "grok-3", "grok-4.3"],
  ["xai", "grok-3-mini-fast", "grok-4.3"],
  ["groq", "meta-llama/llama-4-maverick-17b-128e-instruct", "openai/gpt-oss-120b"],
  ["groq", "meta-llama/llama-4-scout-17b-16e-instruct", "openai/gpt-oss-120b"],
  ["groq", "qwen/qwen3-32b", "openai/gpt-oss-120b"],
  ["groq", "llama-3.3-70b-versatile", "openai/gpt-oss-120b"],
  ["groq", "llama-3.1-8b-instant", "openai/gpt-oss-20b"],
  ["openrouter", "nvidia/nemotron-nano-9b-v2", "google/gemma-4-31b-it:free"],
  ["openrouter", "nvidia/nemotron-nano-9b-v2:free", "google/gemma-4-31b-it:free"],
  ["openrouter", "qwen/qwen3.8-27b:free", "google/gemma-4-31b-it:free"],
  ["moonshot", "kimi-k2.5", "kimi-for-coding"],
  ["moonshot", "k2p6", "kimi-for-coding"],
  ["moonshot", "kimi-k2-thinking", "kimi-for-coding"],
  ["mistral", "mistral-medium-3.5", "mistral-medium-latest"],
  ["mistral", "devstral-2512", "mistral-medium-latest"],
  ["mistral", "devstral-small-2507", "mistral-medium-latest"],
  ["cerebras", "qwen-3-235b-a22b-instruct-2507", "gpt-oss-120b"],
  ["cerebras", "qwen-3-32b", "gpt-oss-120b"],
  ["cerebras", "llama3.1-8b", "qwen-3.8-27b"],
  ["cerebras", "gemma-4-31b", "qwen-3.8-27b"],
  ["cerebras", "zai-glm-4.7", "gpt-oss-120b"],
];

describe("provider model catalog", () => {
  it.each([
    ["openai", "gpt-6.2-sol", "openai-responses", 272_000],
    ["openai", "gpt-6.2-astra", "openai-responses", 272_000],
    ["codex", "gpt-6.2-sol", "openai-codex-responses", 500_000],
    ["codex", "gpt-6.2-astra", "openai-codex-responses", 272_000],
    ["openrouter", "openai/gpt-6.2-sol", "openai-completions", 1_050_000],
    ["openrouter", "openai/gpt-6.2-astra", "openai-completions", 1_050_000],
    ["anthropic", "claude-fable-5-2", "anthropic-messages", 1_000_000],
    ["openrouter", "anthropic/claude-fable-5.2", "anthropic-messages", 1_000_000],
  ] as const)("offers and resolves %s/%s", (provider, id, api, contextWindow) => {
    expect(getModelsForProvider(provider).map((model) => model.value)).toContain(id);
    expect(getProviderModel(provider, id)).toMatchObject({
      id,
      api,
      contextWindow,
      reasoning: true,
    });
  });
  it.each([
    ["mistral", "mistral-large-2512"],
    ["huggingface", "stepfun-ai/Step-3.7-Flash"],
    ["codex", "gpt-5.5"],
    ["codex", "gpt-5.3-codex-spark"],
    ["codex", "gpt-5.4"],
    ["codex", "gpt-5.4-mini"],
    ["cerebras", "gemma-4-31b"],
    ["cerebras", "zai-glm-4.7"],
    ["openrouter", "nvidia/nemotron-nano-9b-v2:free"],
  ])("removes unavailable %s/%s from the picker", (provider, modelId) => {
    expect(getModelsForProvider(provider).map((model) => model.value)).not.toContain(modelId);
  });

  it("keeps GPT-5.4 models on the direct OpenAI API", () => {
    for (const modelId of ["gpt-5.4", "gpt-5.4-mini"]) {
      expect(getProviderModel("openai", modelId).id).toBe(modelId);
    }
  });

  it("resolves GPT-6.1 Sol through OpenAI Responses", () => {
    const model = getProviderModel("openai", "gpt-6.1-sol");
    expect(model.api).toBe("openai-responses");
    expect(model.contextWindow).toBe(272_000);
    expect(model.maxTokens).toBe(128_000);
  });

  it("contains unique model IDs with registry-backed context labels", () => {
    for (const provider of getSupportedProviders()) {
      const options = getModelsForProvider(provider.id);
      const modelIds = options.map((model) => model.value);
      expect(new Set(modelIds).size, `${provider.id} duplicate model IDs`).toBe(modelIds.length);

      if (PROVIDERS_WITHOUT_PI_REGISTRY_MODELS.has(provider.id)) continue;

      for (const option of options) {
        const model = getProviderModel(provider.id, option.value);
        if (/\b(?:vision|multimodal)\b/i.test(option.description)) {
          expect(model.input, `${provider.id}/${option.value} vision label`).toContain("image");
        }
        if (/\breasoning\b/i.test(option.description)) {
          expect(model.reasoning, `${provider.id}/${option.value} reasoning label`).toBe(true);
        }

        const contextLabel = option.description.match(
          /(\d+(?:\.\d+)?)\s*([KM])(?:\s+effective)?\s+context/i
        );
        if (!contextLabel) continue;

        const multiplier = contextLabel[2]?.toUpperCase() === "M" ? 1_000_000 : 1_000;
        const statedContext = Number(contextLabel[1]) * multiplier;
        const registryContext = model.contextWindow;
        const relativeDifference = Math.abs(registryContext - statedContext) / registryContext;

        expect(relativeDifference, `${provider.id}/${option.value} context label`).toBeLessThan(
          0.05
        );
      }
    }
  });

  it("contains resolvable defaults and utility models", () => {
    for (const provider of getSupportedProviders()) {
      if (provider.id === "local") continue;

      const modelIds = getModelsForProvider(provider.id).map((model) => model.value);
      expect(modelIds[0], `${provider.id} first model`).toBe(provider.defaultModel);
      expect(modelIds, `${provider.id} catalog`).toContain(provider.utilityModel);

      if (PROVIDERS_WITHOUT_PI_REGISTRY_MODELS.has(provider.id)) continue;
      expect(getProviderModel(provider.id, provider.defaultModel).id).toBe(provider.defaultModel);
      expect(getProviderModel(provider.id, provider.utilityModel).id).toBe(provider.utilityModel);
    }
  });

  it("resolves every static catalog entry through the model resolver", () => {
    for (const provider of getSupportedProviders()) {
      if (PROVIDERS_WITHOUT_PI_REGISTRY_MODELS.has(provider.id)) continue;

      for (const option of getModelsForProvider(provider.id)) {
        expect(getProviderModel(provider.id, option.value).id).toBe(option.value);
      }
    }
  });

  it.each([
    ["openai", "gpt-6.1-terra"],
    ["codex", "gpt-6.1-terra"],
    ["moonshot", "k3.1-pro"],
    ["moonshot", "k3.1-pro-highspeed"],
    ["openrouter", "openai/gpt-6.1-terra"],
    ["openrouter", "openai/gpt-6.1-terra-pro"],
    ["openrouter", "moonshotai/kimi-k3.1-pro"],
    ["mistral", "zai-glm-5-4"],
    ["mistral", "zai-glm-5-3"],
    ["mistral", "deepseek-v4-1-flash-1017"],
    ["mistral", "zai-glm-5-3-flash"],
    ["huggingface", "MiniMaxAI/MiniMax-M3.1-Flash"],
    ["anthropic", "claude-sonnet-5-5"],
    ["anthropic", "claude-haiku-5-5"],
    ["google", "gemini-4-carbon"],
    ["google", "gemini-4-neon"],
    ["google", "gemini-3.8-flash"],
    ["google", "gemini-4-hydrogen"],
    ["zai", "glm-5.3"],
    ["zai", "glm-5.3-flash"],
    ["zai", "glm-5.3-highspeed"],
    ["zai", "glm-5.2-highspeed"],
    ["minimax", "MiniMax-M3.1-Flash"],
    ["groq", "qwen/qwen3.8-27b"],
    ["xai", "grok-4.6"],
    ["mistral", "mistral-large-4"],
    ["huggingface", "deepseek-ai/DeepSeek-V4.1-Flash"],
    ["huggingface", "moonshotai/Kimi-K3"],
    ["huggingface", "zai-org/GLM-5.3"],
    ["huggingface", "zai-org/GLM-5.3-Flash"],
    ["huggingface", "Qwen/Qwen3.8-27B"],
    ["openrouter", "openai/gpt-6.1-sol"],
    ["openrouter", "openai/gpt-6.1-sol-pro"],
    ["openrouter", "anthropic/claude-sonnet-5.5"],
    ["openrouter", "anthropic/claude-haiku-5.5"],
    ["openai", "gpt-6.3-astra"],
    ["zai", "glm-5.4"],
    ["minimax", "MiniMax-M4"],
    ["huggingface", "moonshotai/Kimi-K3.1-Pro"],
    ["huggingface", "Qwen/Qwen4-35B-A3B"],
    ["openrouter", "openai/gpt-6.3-astra"],
    ["openrouter", "openai/gpt-6.2-astra-pro"],
    ["openrouter", "openai/gpt-6.2-sol-pro"],
    ["openrouter", "google/gemini-4-carbon"],
    ["openrouter", "google/gemini-4-neon"],
    ["openrouter", "google/gemini-4-hydrogen"],
    ["openrouter", "z-ai/glm-5.4"],
    ["openrouter", "minimax/minimax-m4"],
    ["openrouter", "x-ai/grok-4.6"],
    ["openrouter", "qwen/qwen4-max"],
    ["openrouter", "qwen/qwen4-35b-a3b"],
    ["openrouter", "minimax/minimax-m3.1-flash"],
  ])("offers and resolves %s/%s with its model capabilities", (provider, modelId) => {
    expect(getModelsForProvider(provider).map((option) => option.value)).toContain(modelId);
    const model = getProviderModel(provider as SupportedProvider, modelId);
    expect(model.id).toBe(modelId);
    expect(model.reasoning).toBe(true);
    expect(model.contextWindow).toBeGreaterThanOrEqual(131_000);
  });

  it("omits Qwen3 Coder Next from the HuggingFace picker", () => {
    expect(getModelsForProvider("huggingface").map((option) => option.value)).not.toContain(
      "Qwen/Qwen3-Coder-Next"
    );
  });

  it("keeps paid MiniMax OpenRouter limits, capabilities and pricing", () => {
    const model = getProviderModel("openrouter", "minimax/minimax-m3.1-flash");
    expect(isCustomOpenRouterModel(model)).toBe(false);
    expect(model.contextWindow).toBe(1_048_576);
    expect(model.maxTokens).toBe(524_288);
    expect(model.input).toContain("image");
    expect(model.cost).toEqual({ input: 0.075, output: 0.3, cacheRead: 0.0075, cacheWrite: 0 });
    expect(model.thinkingLevelMap?.off).toBeNull();
    expect(model.compat).toMatchObject({ thinkingFormat: "openrouter", supportsStrictMode: true });
  });

  it.each([
    ["openai", "gpt-4o"],
    ["openai", "gpt-4.1"],
    ["openai", "gpt-4.1-mini"],
    ["openai", "gpt-5.4-nano"],
    ["anthropic", "claude-opus-4-5-20251101"],
    ["google", "gemini-4-argon"],
    ["google", "gemini-3.7-flash"],
    ["google", "gemini-3.5-flash"],
    ["mistral", "mistral-medium-latest"],
    ["mistral", "mistral-large-4-0-8"],
    ["huggingface", "zai-org/GLM-5.1"],
  ] as const)("hides %s/%s but still resolves explicit configurations", (provider, id) => {
    expect(getModelsForProvider(provider).map((model) => model.value)).not.toContain(id);
    expect(getProviderModel(provider, id).id).toBe(id);
  });

  it.each([
    ["deepseek", "deepseek-flash", "https://api.deepseek.com"],
    ["moonshot", "k3.1-pro", "https://api.kimi.com/coding/v1"],
    ["moonshotai", "kimi-k3.1-pro", "https://api.moonshot.ai/v1"],
  ] as const)("routes %s to its own API", (provider, id, baseUrl) => {
    expect(getModelsForProvider(provider)[0].value).toBe(id);
    expect(getProviderModel(provider, id).baseUrl).toBe(baseUrl);
  });

  it.each(LEGACY_MODEL_CASES)("maps %s/%s to %s", (provider, legacyId, replacementId) => {
    expect(getProviderModel(provider, legacyId).id).toBe(replacementId);
  });
});
