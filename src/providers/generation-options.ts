import { thinkingBudgetForLevel } from "@earendil-works/pi-ai/api/simple-options";
import {
  usesGoogleThinkingLevel,
  resolveGoogleThinkingLevel,
  toGoogleThinkingLevel,
} from "@earendil-works/pi-ai/api/google-shared";
import { clampThinkingLevel, hasApi, type Api, type Model } from "@earendil-works/pi-ai/compat";
import type { AgentConfig } from "../config/schema.js";
import type { SupportedProvider } from "../config/providers.js";

const GOOGLE_MODELS_WITHOUT_SAMPLING_PARAMS = new Set([
  "gemini-4-argon",
  "gemini-3.8-flash",
  "gemini-3.7-flash",
  "gemini-3.6-flash",
  "gemini-3.5-flash-lite",
]);

export function modelSupportsTemperature(provider: SupportedProvider, model: Model<Api>): boolean {
  if (provider === "codex" || provider === "grok-build") return false;
  // Responses reasoning models reject sampling controls. Their capabilities come
  // from the catalog, including models introduced after this release.
  if (provider === "openai" && model.reasoning) return false;
  if (hasApi(model, "anthropic-messages")) {
    return (
      model.compat?.supportsTemperature !== false &&
      model.compat?.forceAdaptiveThinking !== true &&
      model.compat?.supportsMidConvoEffort !== true
    );
  }
  if (provider === "openrouter") {
    if (model.id.startsWith("openai/") && model.reasoning) return false;
    // The OpenRouter catalog does not yet expose sampling compatibility for
    // these models, so retain the verified gateway exceptions.
    return ![
      "anthropic/claude-fable-5.1",
      "anthropic/claude-opus-5.5",
      "google/gemini-3.8-flash",
    ].includes(model.id);
  }
  if (provider === "google" && GOOGLE_MODELS_WITHOUT_SAMPLING_PARAMS.has(model.id)) return false;
  return true;
}

export function getCacheRetention(provider: SupportedProvider): "none" | "long" {
  return provider === "grok-build" || provider === "groq" || provider === "cerebras"
    ? "none"
    : "long";
}

export function getReasoningOptions(
  provider: SupportedProvider,
  model: Model<Api>,
  reasoningEffort: AgentConfig["reasoning_effort"],
  maxTokens: number
): Record<string, unknown> {
  if (!model.reasoning) return {};
  const requiresZaiThinking = provider === "zai" && model.thinkingLevelMap?.off === null;
  const adaptiveThinking =
    hasApi(model, "anthropic-messages") && model.compat?.forceAdaptiveThinking === true;
  const openAiThinking =
    hasApi(model, "openai-responses") ||
    hasApi(model, "openai-codex-responses") ||
    (hasApi(model, "openai-completions") &&
      (model.compat?.supportsReasoningEffort !== false || requiresZaiThinking));
  const level = clampThinkingLevel(model, reasoningEffort === "none" ? "off" : reasoningEffort);
  if (hasApi(model, "anthropic-messages") && !adaptiveThinking) {
    if (level === "off") return { thinkingEnabled: false };
    const budget = Math.min(thinkingBudgetForLevel(level), Math.max(0, maxTokens - 1024));
    if (budget < 1024) {
      if (model.thinkingLevelMap?.off === null)
        throw new Error("Output budget cannot fit required thinking and an answer");
      return { thinkingEnabled: false };
    }
    return { thinkingEnabled: true, thinkingBudgetTokens: budget };
  }
  if (hasApi(model, "google-generative-ai")) {
    if (level === "off") return { thinking: { enabled: false } };
    if (usesGoogleThinkingLevel(model))
      return {
        thinking: {
          enabled: true,
          level: toGoogleThinkingLevel(resolveGoogleThinkingLevel(model, level)),
        },
      };
    const minimum = model.id.includes("flash-lite") ? 512 : 128;
    const budget = Math.min(thinkingBudgetForLevel(level), Math.max(0, maxTokens - 1024));
    return {
      thinking: { enabled: budget >= minimum, ...(budget >= minimum && { budgetTokens: budget }) },
    };
  }
  if (hasApi(model, "mistral-conversations")) {
    const mapped = model.thinkingLevelMap?.[level];
    return model.thinkingLevelMap
      ? { reasoningEffort: mapped ?? (level === "off" ? "none" : level) }
      : { ...(level !== "off" ? { promptMode: "reasoning" } : {}) };
  }
  if (!adaptiveThinking && !openAiThinking) return {};
  const mapped = model.thinkingLevelMap?.[level];
  if (adaptiveThinking) {
    return level === "off"
      ? { thinkingEnabled: false }
      : { thinkingEnabled: true, effort: mapped ?? (level === "minimal" ? "low" : level) };
  }
  return { reasoningEffort: mapped ?? (level === "off" ? "none" : level) };
}

export function getProviderPayloadOptions(provider: SupportedProvider): Record<string, unknown> {
  if (provider !== "grok-build") return {};

  return {
    onPayload: (payload: unknown) => ({
      ...(payload && typeof payload === "object" ? payload : {}),
      parallel_tool_calls: false,
    }),
  };
}
