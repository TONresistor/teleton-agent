import {
  type createPrompter,
  CancelledError,
  input,
  select,
  confirm,
  password,
  inquirerTheme as theme,
  noteBox,
  TON,
  GREEN,
  DIM,
} from "../../prompts.js";
import { maskSecret } from "../../../utils/mask.js";
import { getModelsForProvider } from "../../../config/model-catalog.js";
import {
  getSupportedProviders,
  getProviderMetadata,
  validateApiKeyFormat,
  type SupportedProvider,
} from "../../../config/providers.js";
import { getCodexApiKey, isCodexTokenValid } from "../../../providers/codex-credentials.js";
import {
  getGrokBuildCliVersion,
  getGrokBuildApiKey,
  isGrokBuildTokenValid,
} from "../../../providers/grok-build-credentials.js";
import type { OnboardOptions } from "../onboard.js";
import { STEPS, redraw } from "./wizard.js";

/**
 * Auto-detect provider credentials (Codex), with a manual
 * API-key fallback. Returns the resolved api key (empty when auto-detected,
 * since it is read at runtime) and the STEPS[1].value status string.
 */
async function handleAutoDetectedProvider(opts: {
  getKey: () => string;
  isValid: () => boolean;
  displayName: string;
  noteTitle: string;
  detectedFromMsg: string;
  statusExpiredMsg: string;
  noteFooterMsg: string;
  notFoundHint: string;
  fallbackKeyLabel?: string;
  prompter: ReturnType<typeof createPrompter>;
}): Promise<{ apiKey: string; stepValue: string }> {
  let apiKey = "";
  let detected = false;
  try {
    const key = opts.getKey();
    const valid = opts.isValid();
    apiKey = ""; // Don't store in config — auto-detected at runtime
    detected = true;
    const masked = maskSecret(key, 12, 4);
    noteBox(
      `${opts.detectedFromMsg}\n` +
        `Key: ${masked}\n` +
        `Status: ${valid ? GREEN("valid ✓") : opts.statusExpiredMsg}\n` +
        opts.noteFooterMsg,
      opts.noteTitle,
      TON
    );
    await confirm({
      message: "Continue with auto-detected credentials?",
      default: true,
      theme,
    });
  } catch (error) {
    if (error instanceof CancelledError) throw error;
    opts.prompter.warn(opts.notFoundHint);
    if (!opts.fallbackKeyLabel) {
      throw new CancelledError();
    }
    const useFallback = await confirm({
      message: "Enter an API key manually instead?",
      default: true,
      theme,
    });
    if (useFallback) {
      apiKey = await password({
        message: opts.fallbackKeyLabel,
        theme,
        validate: (value = "") => {
          if (!value || value.trim().length === 0) return "API key is required";
          return true;
        },
      });
    } else {
      throw new CancelledError();
    }
  }

  const stepValue = detected
    ? `${opts.displayName}  ${DIM("auto-detected ✓")}`
    : `${opts.displayName}  ${DIM(maskSecret(apiKey))}`;
  return { apiKey, stepValue };
}

/** Step 1: Provider — select provider, resolve API key/base URL, pick model. */
export async function stepProvider(
  options: OnboardOptions,
  prompter: ReturnType<typeof createPrompter>
): Promise<{
  selectedProvider: SupportedProvider;
  apiKey: string;
  localBaseUrl: string;
  gocoonInstance: number;
  selectedModel: string;
}> {
  redraw(1);

  const providers = getSupportedProviders();
  const selectedProvider = await select({
    message: "AI Provider",
    default: "anthropic",
    theme,
    choices: providers.map((p) => ({
      value: p.id,
      name: p.displayName,
      description:
        p.toolLimit !== null ? `${p.defaultModel} (max ${p.toolLimit} tools)` : `${p.defaultModel}`,
    })),
  });

  const providerMeta = getProviderMetadata(selectedProvider);

  // Tool limit warning
  if (providerMeta.toolLimit !== null) {
    noteBox(
      `${providerMeta.displayName} supports max ${providerMeta.toolLimit} tools.\n` +
        "Teleton currently has ~116 tools. If more tools are added,\n" +
        "some may be truncated.",
      "Tool Limit"
    );
  }

  // API key (or Gocoon / Local setup)
  let apiKey = "";
  let localBaseUrl = "";
  let gocoonInstance = 10000;
  if (selectedProvider === "gocoon") {
    // Gocoon — no API key, decentralized LLM on TON via the gocoon-runner
    apiKey = "";

    const gocoonPort = await input({
      message: "gocoon-runner HTTP port",
      default: "10000",
      theme,
      validate: (value = "") => {
        const n = parseInt(value.trim(), 10);
        return n >= 1 && n <= 65535 ? true : "Must be a port number (1-65535)";
      },
    });
    gocoonInstance = parseInt(gocoonPort.trim(), 10);

    noteBox(
      "Gocoon — Decentralized LLM on TON\n" +
        "No API key needed. Requires the gocoon runner running externally.\n" +
        `Teleton will connect to http://localhost:${gocoonInstance}/v1/`,
      "Gocoon",
      TON
    );

    STEPS[1].value = `${providerMeta.displayName}  ${DIM(`port ${gocoonInstance}`)}`;
  } else if (selectedProvider === "local") {
    // Local LLM — no API key, needs base URL
    apiKey = "";

    localBaseUrl = await input({
      message: "Local LLM server URL",
      default: "http://localhost:11434/v1",
      theme,
      validate: (value = "") => {
        try {
          new URL(value.trim());
          return true;
        } catch {
          return "Must be a valid URL (e.g. http://localhost:11434/v1)";
        }
      },
    });
    localBaseUrl = localBaseUrl.trim();

    noteBox(
      "Local LLM — OpenAI-compatible server\n" +
        "No API key needed. Models auto-discovered at startup.\n" +
        `Teleton will connect to ${localBaseUrl}`,
      "Local LLM",
      TON
    );

    STEPS[1].value = `${providerMeta.displayName}  ${DIM(localBaseUrl)}`;
  } else if (selectedProvider === "codex") {
    // Codex — auto-detect credentials from ~/.codex/auth.json
    const result = await handleAutoDetectedProvider({
      getKey: getCodexApiKey,
      isValid: isCodexTokenValid,
      displayName: providerMeta.displayName,
      noteTitle: "Codex",
      detectedFromMsg: "Credentials auto-detected from Codex CLI",
      statusExpiredMsg: "expired (run codex to re-authenticate)",
      noteFooterMsg: "Token read from ~/.codex/auth.json",
      notFoundHint:
        "Codex credentials not found. Make sure Codex CLI is installed and authenticated.",
      fallbackKeyLabel: "OpenAI API Key (fallback)",
      prompter,
    });
    apiKey = result.apiKey;
    STEPS[1].value = result.stepValue;
  } else if (selectedProvider === "grok-build") {
    const grokCliVersion = getGrokBuildCliVersion();
    const result = await handleAutoDetectedProvider({
      getKey: getGrokBuildApiKey,
      isValid: isGrokBuildTokenValid,
      displayName: providerMeta.displayName,
      noteTitle: "Grok Build",
      detectedFromMsg: "Credentials auto-detected from Grok CLI",
      statusExpiredMsg: "expired (run grok login to re-authenticate)",
      noteFooterMsg:
        `Grok CLI ${grokCliVersion}\n` +
        "Token read from $GROK_HOME/auth.json (default: ~/.grok/auth.json)",
      notFoundHint:
        "Grok Build credentials not found. Make sure Grok CLI is installed and authenticated.",
      prompter,
    });
    apiKey = result.apiKey;
    STEPS[1].value = result.stepValue;
  } else {
    // Standard providers — API key required
    const envApiKey = process.env.TELETON_API_KEY;
    if (options.apiKey) {
      apiKey = options.apiKey;
    } else if (envApiKey) {
      const validationError = validateApiKeyFormat(selectedProvider, envApiKey);
      if (validationError) {
        prompter.warn(`TELETON_API_KEY env var found but invalid: ${validationError}`);
        apiKey = await password({
          message: `${providerMeta.displayName} API Key (${providerMeta.keyHint})`,
          theme,
          validate: (value = "") => validateApiKeyFormat(selectedProvider, value) ?? true,
        });
      } else {
        prompter.log(`Using API key from TELETON_API_KEY env var`);
        apiKey = envApiKey;
      }
    } else {
      noteBox(
        `${providerMeta.displayName} API key required.\nGet it at: ${providerMeta.consoleUrl}`,
        "API Key",
        TON
      );
      apiKey = await password({
        message: `${providerMeta.displayName} API Key (${providerMeta.keyHint})`,
        theme,
        validate: (value = "") => validateApiKeyFormat(selectedProvider, value) ?? true,
      });
    }

    const maskedKey = maskSecret(apiKey);
    STEPS[1].value = `${providerMeta.displayName}  ${DIM(maskedKey)}`;
  }

  // Model selection (advanced mode only, after provider + API key)
  let selectedModel: string = providerMeta.defaultModel;

  if (selectedProvider !== "gocoon" && selectedProvider !== "local") {
    const providerModels = getModelsForProvider(selectedProvider);
    const modelChoices = [
      ...providerModels,
      { value: "__custom__", name: "Custom", description: "Enter a model ID manually" },
    ];

    const modelChoice = await select({
      message: "Model",
      default: providerMeta.defaultModel,
      theme,
      choices: modelChoices,
    });

    if (modelChoice === "__custom__") {
      const customModel = await input({
        message: "Model ID",
        default: providerMeta.defaultModel,
        theme,
      });
      if (customModel?.trim()) selectedModel = customModel.trim();
    } else {
      selectedModel = modelChoice;
    }

    const modelLabel = providerModels.find((m) => m.value === selectedModel)?.name ?? selectedModel;
    STEPS[1].value = `${STEPS[1].value ?? providerMeta.displayName}, ${modelLabel}`;
  }

  return { selectedProvider, apiKey, localBaseUrl, gocoonInstance, selectedModel };
}
