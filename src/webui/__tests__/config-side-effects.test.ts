import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Hono } from "hono";

vi.mock("../../utils/logger.js", () => ({
  createLogger: vi.fn(() => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  })),
}));

const mockReadRawConfig = vi.fn();
const mockWriteRawConfig = vi.fn();
const restoreConfig = vi.fn();

vi.mock("../../config/configurable-keys.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../config/configurable-keys.js")>();
  return {
    ...actual,
    readRawConfig: (...args: any[]) => mockReadRawConfig(...args),
    readConfigSnapshot: (path: string) => ({
      raw: structuredClone(mockReadRawConfig(path)),
      restore: restoreConfig,
    }),
    writeRawConfig: (...args: any[]) => mockWriteRawConfig(...args),
  };
});

// Mock the side-effect targets
const mockSetTonapiKey = vi.fn();
const mockSetToncenterApiKey = vi.fn();
const mockInvalidateEndpointCache = vi.fn();
const mockInvalidateTonClientCache = vi.fn();

vi.mock("../../constants/api-endpoints.js", () => ({
  setTonapiKey: (...args: any[]) => mockSetTonapiKey(...args),
}));
vi.mock("../../ton/endpoint.js", () => ({
  setToncenterApiKey: (...args: any[]) => mockSetToncenterApiKey(...args),
  invalidateEndpointCache: (...args: any[]) => mockInvalidateEndpointCache(...args),
}));
vi.mock("../../ton/wallet-service.js", () => ({
  invalidateTonClientCache: (...args: any[]) => mockInvalidateTonClientCache(...args),
}));

import { createConfigRoutes } from "../routes/config.js";
import type { WebUIServerDeps } from "../types.js";

function createTestApp(
  mockConfig: Record<string, any>,
  runtime?: { reloadConfig: () => any; applyConfigKey: (key: string, value: unknown) => void }
) {
  const deps = {
    configPath: "/tmp/test.yaml",
    agent: {
      getConfig: () => mockConfig,
    },
    ...runtime,
  } as unknown as WebUIServerDeps;

  const app = new Hono();
  app.route("/api/config", createConfigRoutes(deps));
  return app;
}

describe("Config side-effects on PUT/DELETE", () => {
  let app: ReturnType<typeof createTestApp>;

  beforeEach(() => {
    vi.clearAllMocks();
    app = createTestApp({ agent: { api_key: "sk-test" } });
    mockReadRawConfig.mockReturnValue({ agent: { api_key: "sk-test" } });
    mockWriteRawConfig.mockImplementation(() => {});
  });

  it("applies the effective key to clients when the environment overrides YAML", async () => {
    const applyConfigKey = vi.fn();
    app = createTestApp(
      {},
      { reloadConfig: () => ({ toncenter_api_key: "environment" }), applyConfigKey }
    );
    const res = await app.request("/api/config/toncenter_api_key", {
      method: "PUT",
      body: JSON.stringify({ value: "configured-value" }),
    });
    expect(res.status).toBe(200);
    expect(applyConfigKey).toHaveBeenCalledWith("toncenter_api_key", "environment");
    expect(mockSetToncenterApiKey).toHaveBeenCalledWith("environment");
  });

  it("PUT tonapi_key calls setTonapiKey", async () => {
    const res = await app.request("/api/config/tonapi_key", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ value: "test-key-12345" }),
    });
    expect(res.status).toBe(200);
    expect(mockSetTonapiKey).toHaveBeenCalledWith("test-key-12345");
  });

  it("PUT toncenter_api_key calls all three setters", async () => {
    const res = await app.request("/api/config/toncenter_api_key", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ value: "toncenter-key-123" }),
    });
    expect(res.status).toBe(200);
    expect(mockSetToncenterApiKey).toHaveBeenCalledWith("toncenter-key-123");
    expect(mockInvalidateEndpointCache).toHaveBeenCalled();
    expect(mockInvalidateTonClientCache).toHaveBeenCalled();
  });

  it("DELETE tonapi_key calls setTonapiKey(undefined)", async () => {
    const res = await app.request("/api/config/tonapi_key", {
      method: "DELETE",
    });
    expect(res.status).toBe(200);
    expect(mockSetTonapiKey).toHaveBeenCalledWith(undefined);
  });

  it("DELETE toncenter_api_key calls all three with undefined", async () => {
    const res = await app.request("/api/config/toncenter_api_key", {
      method: "DELETE",
    });
    expect(res.status).toBe(200);
    expect(mockSetToncenterApiKey).toHaveBeenCalledWith(undefined);
    expect(mockInvalidateEndpointCache).toHaveBeenCalled();
    expect(mockInvalidateTonClientCache).toHaveBeenCalled();
  });

  it("PUT a non-side-effect key does NOT call any setter", async () => {
    const res = await app.request("/api/config/agent.temperature", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ value: "0.7" }),
    });
    expect(res.status).toBe(200);
    expect(mockSetTonapiKey).not.toHaveBeenCalled();
    expect(mockSetToncenterApiKey).not.toHaveBeenCalled();
    expect(mockInvalidateEndpointCache).not.toHaveBeenCalled();
    expect(mockInvalidateTonClientCache).not.toHaveBeenCalled();
  });

  it("DELETE reapplies the validated schema default instead of leaving undefined", async () => {
    const applyConfigKey = vi.fn();
    app = createTestApp(
      { agent: { max_agentic_iterations: 7 } },
      {
        reloadConfig: () => ({ agent: { max_agentic_iterations: 5 } }),
        applyConfigKey,
      }
    );
    mockReadRawConfig.mockReturnValue({ agent: { max_agentic_iterations: 7 } });

    const res = await app.request("/api/config/agent.max_agentic_iterations", {
      method: "DELETE",
    });

    expect(res.status).toBe(200);
    expect(applyConfigKey).toHaveBeenCalledWith("agent.max_agentic_iterations", 5);
  });

  it("does not mutate runtime state for restart-only keys", async () => {
    const applyConfigKey = vi.fn();
    app = createTestApp(
      { embedding: { provider: "local" } },
      {
        reloadConfig: () => ({ embedding: { provider: "none" } }),
        applyConfigKey,
      }
    );
    mockReadRawConfig.mockReturnValue({ embedding: { provider: "local" } });

    const res = await app.request("/api/config/embedding.provider", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ value: "none" }),
    });

    expect(res.status).toBe(200);
    expect(applyConfigKey).not.toHaveBeenCalled();
  });

  describe("live provider switching", () => {
    const original = {
      provider: "openrouter",
      model: "custom/provider-model",
      api_key: "old-test-key",
      base_url: "https://old.invalid",
      utility_model: "old-model",
      temperature: 0.3,
    };
    const applyConfigKey = vi.fn();
    const change = (body: object) =>
      app.request("/api/config/agent.provider", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

    beforeEach(() => {
      vi.stubEnv("TELETON_API_KEY", undefined);
      vi.stubEnv("TELETON_BASE_URL", undefined);
      app = createTestApp({ agent: original }, { reloadConfig: vi.fn(), applyConfigKey });
      mockReadRawConfig.mockImplementation(() => ({ agent: { ...original } }));
    });
    afterEach(() => {
      vi.unstubAllEnvs();
      vi.restoreAllMocks();
    });

    it("persists and applies one complete selection", async () => {
      const res = await change({ value: "anthropic", apiKey: "sk-ant-test-key" });
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ data: { hotReload: "instant" } });
      const agent = {
        provider: "anthropic",
        model: "claude-haiku-5-5",
        api_key: "sk-ant-test-key",
        temperature: 0.3,
      };
      expect(mockWriteRawConfig).toHaveBeenCalledOnce();
      expect(mockWriteRawConfig.mock.calls[0][0].agent).toEqual(agent);
      expect(applyConfigKey).toHaveBeenCalledOnce();
      expect(applyConfigKey).toHaveBeenCalledWith("agent", agent);
    });

    it("rejects a missing or incompatible key before saving", async () => {
      expect((await change({ value: "anthropic" })).status).toBe(400);
      expect((await change({ value: "anthropic", apiKey: "invalid-test-key" })).status).toBe(400);
      expect(mockWriteRawConfig).not.toHaveBeenCalled();
      expect(applyConfigKey).not.toHaveBeenCalled();
    });

    it("keeps the active provider if persistence fails", async () => {
      mockWriteRawConfig.mockImplementationOnce(() => {
        throw new Error("write failed");
      });
      expect((await change({ value: "anthropic", apiKey: "sk-ant-test-key" })).status).toBe(500);
      expect(applyConfigKey).not.toHaveBeenCalled();
    });

    it("rolls back both settings if runtime application fails", async () => {
      applyConfigKey.mockImplementationOnce(() => {
        throw new Error("apply failed");
      });
      expect((await change({ value: "anthropic", apiKey: "sk-ant-test-key" })).status).toBe(500);
      expect(restoreConfig).toHaveBeenCalledOnce();
      expect(applyConfigKey).toHaveBeenLastCalledWith("agent", original);
    });

    it("discovers local models before switching and drops the previous key", async () => {
      const baseUrl = "http://localhost:11434/v1";
      vi.spyOn(globalThis, "fetch")
        .mockResolvedValueOnce(Response.json({ data: [] }))
        .mockResolvedValueOnce(Response.json({ data: [{ id: "local-model" }] }));
      expect((await change({ value: "local", baseUrl })).status).toBe(400);
      expect(mockWriteRawConfig).not.toHaveBeenCalled();
      expect((await change({ value: "local", baseUrl })).status).toBe(200);
      expect(applyConfigKey).toHaveBeenCalledWith(
        "agent",
        expect.objectContaining({
          provider: "local",
          base_url: baseUrl,
          model: "local-model",
          api_key: "",
          utility_model: "local-model",
        })
      );
    });
  });

  it("preserves a custom model when the configured provider does not change", async () => {
    app = createTestApp({
      agent: { provider: "anthropic", model: "custom/anthropic-model" },
    });
    mockReadRawConfig.mockReturnValue({
      agent: { provider: "anthropic", model: "custom/anthropic-model" },
    });

    const res = await app.request("/api/config/agent.provider", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ value: "anthropic" }),
    });

    expect(res.status).toBe(200);
    expect(mockWriteRawConfig.mock.calls[0]?.[0]).toMatchObject({
      agent: {
        provider: "anthropic",
        model: "custom/anthropic-model",
      },
    });
  });
});
