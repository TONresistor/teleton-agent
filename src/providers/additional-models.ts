import { getModel, type Api, type Model } from "@earendil-works/pi-ai/compat";

/** Models missing from the bundled pi-ai catalog, including retained legacy models. */
export const ADDITIONAL_MODELS: Record<string, Model<Api>> = {
  "mistral:mistral-large-4-0-8": {
    ...getModel("mistral", "mistral-large-4"),
    id: "mistral-large-4-0-8",
    name: "Mistral Large 4.0.8",
  },
  "huggingface:zai-org/GLM-5.1": {
    id: "zai-org/GLM-5.1",
    name: "GLM-5.1",
    api: "openai-completions",
    provider: "huggingface",
    baseUrl: "https://router.huggingface.co/v1",
    reasoning: true,
    input: ["text"],
    cost: { input: 1, output: 3.2, cacheRead: 0.2, cacheWrite: 0 },
    contextWindow: 202752,
    maxTokens: 131072,
    compat: { supportsStrictMode: true, supportsDeveloperRole: false },
  },
  "zai:glm-5.1": {
    id: "glm-5.1",
    name: "GLM-5.1",
    api: "openai-completions",
    provider: "zai",
    baseUrl: "https://api.z.ai/api/coding/paas/v4",
    reasoning: true,
    input: ["text"],
    cost: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
    },
    compat: {
      supportsStore: false,
      supportsDeveloperRole: false,
      supportsReasoningEffort: false,
      thinkingFormat: "zai",
      zaiToolStream: true,
    },
    contextWindow: 200000,
    maxTokens: 131072,
  },
};
