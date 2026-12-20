import { Hono } from "hono";
import type { WebUIServerDeps, APIResponse, ConfigKeyData } from "../types.js";
import {
  CONFIGURABLE_KEYS,
  getNestedValue,
  setNestedValue,
  deleteNestedValue,
  readRawConfig,
  writeRawConfig,
} from "../../config/configurable-keys.js";
import { getModelsForProvider } from "../../config/model-catalog.js";
import {
  getProviderMetadata,
  validateApiKeyFormat,
  type SupportedProvider,
} from "../../config/providers.js";
import { setTonapiKey } from "../../constants/api-endpoints.js";
import { setToncenterApiKey, invalidateEndpointCache } from "../../ton/endpoint.js";
import { invalidateTonClientCache } from "../../ton/wallet-service.js";
import { apiError } from "../http.js";
/** Side-effects to run when specific config keys change at runtime. */
const CONFIG_SIDE_EFFECTS: Record<string, (value: string | undefined) => void> = {
  tonapi_key: (v) => setTonapiKey(v),
  toncenter_api_key: (v) => {
    setToncenterApiKey(v);
    invalidateEndpointCache();
    invalidateTonClientCache();
  },
};

function applyRuntimeValue(
  deps: WebUIServerDeps,
  key: string,
  value: unknown,
  hotReload: "instant" | "restart"
): void {
  if (hotReload !== "instant") return;
  if (deps.reloadConfig && deps.applyConfigKey) {
    const validated = deps.reloadConfig();
    deps.applyConfigKey(key, getNestedValue(validated as unknown as Record<string, unknown>, key));
    return;
  }

  // Backward-compatible path for embedded/test consumers without a config owner.
  const runtimeConfig = deps.agent.getConfig() as unknown as Record<string, unknown>;
  if (value === undefined) deleteNestedValue(runtimeConfig, key);
  else setNestedValue(runtimeConfig, key, value);
}

export function createConfigRoutes(deps: WebUIServerDeps) {
  const app = new Hono();

  // List all configurable keys with masked values
  app.get("/", (c) => {
    try {
      const raw = readRawConfig(deps.configPath);

      const data: ConfigKeyData[] = Object.entries(CONFIGURABLE_KEYS).map(([key, meta]) => {
        const rawValue = getNestedValue(raw, key);
        const isSet =
          rawValue != null &&
          rawValue !== "" &&
          !(Array.isArray(rawValue) && rawValue.length === 0);
        const displayValue = isSet
          ? meta.type === "array"
            ? JSON.stringify(rawValue)
            : meta.mask(String(rawValue))
          : null;
        return {
          key,
          label: meta.label,
          set: isSet,
          value: displayValue,
          sensitive: meta.sensitive,
          type: meta.type,
          category: meta.category,
          description: meta.description,
          hotReload: meta.hotReload,
          ...(meta.options ? { options: meta.options } : {}),
          ...(meta.optionLabels ? { optionLabels: meta.optionLabels } : {}),
          ...(meta.itemType ? { itemType: meta.itemType } : {}),
        };
      });

      const response: APIResponse<ConfigKeyData[]> = { success: true, data };
      return c.json(response);
    } catch (error: unknown) {
      return apiError(c, error, 500);
    }
  });

  // Set a configurable key
  app.put("/:key", async (c) => {
    const key = c.req.param("key");
    const meta = CONFIGURABLE_KEYS[key];
    if (!meta) {
      const allowed = Object.keys(CONFIGURABLE_KEYS).join(", ");
      return c.json(
        {
          success: false,
          error: `Key "${key}" is not configurable. Allowed: ${allowed}`,
        } as APIResponse,
        400
      );
    }

    // Guard: heartbeat.* keys require self_configurable to be true
    if (key.startsWith("heartbeat.") && key !== "heartbeat.self_configurable") {
      const config = deps.agent.getConfig();
      if (config.heartbeat?.self_configurable !== true) {
        return c.json(
          {
            success: false,
            error: `Heartbeat config is locked (self_configurable: false). Set heartbeat.self_configurable to true first.`,
          } as APIResponse,
          403
        );
      }
    }

    let body: { value?: unknown; apiKey?: unknown; baseUrl?: unknown };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ success: false, error: "Invalid JSON body" } as APIResponse, 400);
    }

    const value = body.value;

    // ── Array keys ────────────────────────────────────────────────────
    if (meta.type === "array") {
      if (!Array.isArray(value)) {
        return c.json(
          { success: false, error: "Value must be an array for array keys" } as APIResponse,
          400
        );
      }

      // Validate each item
      for (let i = 0; i < value.length; i++) {
        const itemStr = String(value[i]);
        const itemErr = meta.validate(itemStr);
        if (itemErr) {
          return c.json(
            {
              success: false,
              error: `Invalid item at index ${i} for ${key}: ${itemErr}`,
            } as APIResponse,
            400
          );
        }
      }

      try {
        const parsed = value.map((item) => meta.parse(String(item)));
        const raw = readRawConfig(deps.configPath);
        setNestedValue(raw, key, parsed);
        writeRawConfig(raw, deps.configPath);

        applyRuntimeValue(deps, key, parsed, meta.hotReload);

        const result: ConfigKeyData = {
          key,
          label: meta.label,
          set: parsed.length > 0,
          value: JSON.stringify(parsed),
          sensitive: meta.sensitive,
          type: meta.type,
          category: meta.category,
          description: meta.description,
          hotReload: meta.hotReload,
          ...(meta.itemType ? { itemType: meta.itemType } : {}),
        };
        return c.json({ success: true, data: result } as APIResponse<ConfigKeyData>);
      } catch (error: unknown) {
        return apiError(c, error, 500);
      }
    }

    // ── Scalar keys ───────────────────────────────────────────────────
    if (value == null || typeof value !== "string") {
      return c.json(
        { success: false, error: "Missing or invalid 'value' field" } as APIResponse,
        400
      );
    }

    const validationErr = meta.validate(value);
    if (validationErr) {
      return c.json(
        { success: false, error: `Invalid value for ${key}: ${validationErr}` } as APIResponse,
        400
      );
    }

    try {
      const parsed = meta.parse(value);
      let raw = readRawConfig(deps.configPath);
      const providerChange =
        key === "agent.provider" && value !== (raw.agent?.provider ?? "anthropic");
      let before: ReturnType<typeof readRawConfig> | undefined;
      if (providerChange) {
        const provider = value as SupportedProvider;
        const target = getProviderMetadata(provider);
        if (provider === "gocoon") return apiError(c, "Gocoon requires a separate setup", 400);
        if (process.env.TELETON_API_KEY || process.env.TELETON_BASE_URL) {
          return apiError(c, "Provider is controlled by TELETON_API_KEY or TELETON_BASE_URL", 409);
        }
        const apiKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
        const invalid =
          validateApiKeyFormat(provider, apiKey) ??
          (target.credentialMode === "api-key"
            ? CONFIGURABLE_KEYS["agent.api_key"].validate(apiKey)
            : undefined);
        if (invalid) return apiError(c, invalid, 400);
        let baseUrl: string | undefined;
        let localModel: string | undefined;
        if (provider === "local") {
          baseUrl = typeof body.baseUrl === "string" ? body.baseUrl.trim() : "";
          if (!baseUrl || CONFIGURABLE_KEYS["agent.base_url"].validate(baseUrl))
            return apiError(c, "Enter a local HTTP or HTTPS endpoint", 400);
          const { registerLocalModels } = await import("../../providers/model-resolver.js");
          [localModel] = await registerLocalModels(baseUrl, false);
          if (!localModel) return apiError(c, "No models available at this local endpoint", 400);
        } else if (provider === "codex") {
          const { getCodexApiKey } = await import("../../providers/codex-credentials.js");
          getCodexApiKey();
        } else if (provider === "grok-build") {
          const { assertGrokBuildReady } =
            await import("../../providers/grok-build-credentials.js");
          assertGrokBuildReady();
        }
        const previous = raw.agent?.provider;
        raw = readRawConfig(deps.configPath);
        if (raw.agent?.provider !== previous)
          return apiError(c, "Provider changed. Refresh and retry.", 409);
        before = { ...raw };
        raw.agent = {
          ...raw.agent,
          provider,
          model: localModel ?? target.defaultModel,
          api_key: target.credentialMode === "api-key" ? apiKey : "",
        };
        delete raw.agent.utility_model;
        if (baseUrl) raw.agent.base_url = baseUrl;
        else delete raw.agent.base_url;
      } else {
        setNestedValue(raw, key, parsed);
      }

      // Auto-sync: setting owner_id also adds it to admin_ids
      if (key === "telegram.owner_id" && typeof parsed === "number") {
        const adminIds: number[] = (getNestedValue(raw, "telegram.admin_ids") as number[]) ?? [];
        if (!adminIds.includes(parsed)) {
          setNestedValue(raw, "telegram.admin_ids", [...adminIds, parsed]);
        }
      }

      if (before) {
        const current = deps.agent.getConfig();
        const previous = current.agent;
        const next = {
          ...previous,
          provider: value as SupportedProvider,
          model: raw.agent.model,
          api_key: raw.agent.api_key,
          base_url: raw.agent.base_url,
          utility_model: value === "local" ? raw.agent.model : undefined,
        };
        writeRawConfig(raw, deps.configPath);
        try {
          if (deps.applyConfigKey) deps.applyConfigKey("agent", next);
          else current.agent = next;
        } catch (error) {
          writeRawConfig(before, deps.configPath);
          deps.applyConfigKey?.("agent", previous);
          throw error;
        }
      } else {
        writeRawConfig(raw, deps.configPath);
        applyRuntimeValue(deps, key, parsed, meta.hotReload);
      }
      CONFIG_SIDE_EFFECTS[key]?.(parsed as string);

      // Sync runtime admin_ids too
      if (key === "telegram.owner_id" && typeof parsed === "number") {
        if (deps.reloadConfig && deps.applyConfigKey) {
          const validated = deps.reloadConfig();
          deps.applyConfigKey(
            "telegram.admin_ids",
            getNestedValue(validated as unknown as Record<string, unknown>, "telegram.admin_ids")
          );
        } else {
          const runtimeConfig = deps.agent.getConfig() as unknown as Record<string, unknown>;
          const rtAdminIds =
            (getNestedValue(runtimeConfig, "telegram.admin_ids") as number[]) ?? [];
          if (!rtAdminIds.includes(parsed)) {
            setNestedValue(runtimeConfig, "telegram.admin_ids", [...rtAdminIds, parsed]);
          }
        }
      }

      const result: ConfigKeyData = {
        key,
        label: meta.label,
        set: true,
        value: meta.mask(value),
        sensitive: meta.sensitive,
        type: meta.type,
        category: meta.category,
        description: meta.description,
        hotReload: meta.hotReload,
        ...(meta.options ? { options: meta.options } : {}),
      };
      return c.json({ success: true, data: result } as APIResponse<ConfigKeyData>);
    } catch (error: unknown) {
      return apiError(c, error, 500);
    }
  });

  // Unset a configurable key
  app.delete("/:key", (c) => {
    const key = c.req.param("key");
    if (key === "agent.provider") return apiError(c, "Select a replacement provider", 400);
    const meta = CONFIGURABLE_KEYS[key];
    if (!meta) {
      const allowed = Object.keys(CONFIGURABLE_KEYS).join(", ");
      return c.json(
        {
          success: false,
          error: `Key "${key}" is not configurable. Allowed: ${allowed}`,
        } as APIResponse,
        400
      );
    }

    // Guard: heartbeat.* keys require self_configurable to be true
    if (key.startsWith("heartbeat.") && key !== "heartbeat.self_configurable") {
      const config = deps.agent.getConfig();
      if (config.heartbeat?.self_configurable !== true) {
        return c.json(
          {
            success: false,
            error: `Heartbeat config is locked (self_configurable: false). Set heartbeat.self_configurable to true first.`,
          } as APIResponse,
          403
        );
      }
    }

    try {
      const raw = readRawConfig(deps.configPath);
      deleteNestedValue(raw, key);
      writeRawConfig(raw, deps.configPath);

      applyRuntimeValue(deps, key, undefined, meta.hotReload);
      CONFIG_SIDE_EFFECTS[key]?.(undefined);

      const result: ConfigKeyData = {
        key,
        label: meta.label,
        set: false,
        value: null,
        sensitive: meta.sensitive,
        type: meta.type,
        category: meta.category,
        description: meta.description,
        hotReload: meta.hotReload,
        ...(meta.options ? { options: meta.options } : {}),
        ...(meta.itemType ? { itemType: meta.itemType } : {}),
      };
      return c.json({ success: true, data: result } as APIResponse<ConfigKeyData>);
    } catch (error: unknown) {
      return apiError(c, error, 500);
    }
  });

  // Get model options for a provider
  app.get("/models/:provider", (c) => {
    const provider = c.req.param("provider");
    const models = getModelsForProvider(provider);
    return c.json({ success: true, data: models } as APIResponse);
  });

  // Get provider metadata (for API key UX)
  app.get("/provider-meta/:provider", (c) => {
    const provider = c.req.param("provider");
    try {
      const meta = getProviderMetadata(provider as SupportedProvider);
      const needsKey = meta.credentialMode === "api-key";
      return c.json({
        success: true,
        data: {
          needsKey,
          needsBaseUrl: meta.id === "local",
          keyHint: meta.keyHint,
          keyPrefix: meta.keyPrefix,
          consoleUrl: meta.consoleUrl,
          displayName: meta.displayName,
        },
      } as APIResponse);
    } catch (error: unknown) {
      return apiError(c, error, 400);
    }
  });

  // Validate an API key format for a provider
  app.post("/validate-api-key", async (c) => {
    try {
      const body = await c.req.json<{ provider: string; apiKey: string }>();
      if (!body.provider || !body.apiKey) {
        return c.json({ success: false, error: "Missing provider or apiKey" } as APIResponse, 400);
      }
      const error = validateApiKeyFormat(body.provider as SupportedProvider, body.apiKey);
      return c.json({
        success: true,
        data: { valid: !error, error: error ?? null },
      } as APIResponse);
    } catch (error: unknown) {
      return apiError(c, error, 400);
    }
  });

  return app;
}
