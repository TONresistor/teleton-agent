import { describe, it, expect, vi, beforeEach, type Mock } from "vitest";

// ── vi.mock() calls (before imports) ────────────────────────────────────────

vi.mock("../../ton/wallet-service.js", () => ({
  walletExists: vi.fn(() => false),
  getWalletAddress: vi.fn(() => null),
  generateWallet: vi.fn(),
  importWallet: vi.fn(),
  saveWallet: vi.fn(),
  loadWallet: vi.fn(() => null),
}));

vi.mock("../../workspace/manager.js", () => ({
  ensureWorkspace: vi.fn(() =>
    Promise.resolve({
      root: "/tmp/teleton-test",
      workspace: "/tmp/teleton-test/workspace",
      identityPath: "/tmp/teleton-test/workspace/IDENTITY.md",
      configPath: "/tmp/teleton-test/config.yaml",
      sessionPath: "/tmp/teleton-test/telegram_session.txt",
    })
  ),
  isNewWorkspace: vi.fn(() => true),
}));

const mockAuthManager = {
  getTelegramWallet: vi.fn(),
  sendCode: vi.fn(),
  verifyCode: vi.fn(),
  verifyPassword: vi.fn(),
  resendCode: vi.fn(),
  cancelSession: vi.fn(),
};

const mockGrokCredentials = vi.hoisted(() => ({
  getApiKey: vi.fn(() => "grok-session-token"),
  isValid: vi.fn(() => true),
  getVersion: vi.fn(() => "0.2.93"),
}));

vi.mock("../../providers/grok-build-credentials.js", () => ({
  getGrokBuildApiKey: mockGrokCredentials.getApiKey,
  isGrokBuildTokenValid: mockGrokCredentials.isValid,
  getGrokBuildCliVersion: mockGrokCredentials.getVersion,
  assertGrokBuildReady: () => {
    const version = mockGrokCredentials.getVersion();
    mockGrokCredentials.getApiKey();
    if (!mockGrokCredentials.isValid()) throw new Error("Grok Build CLI session is expired");
    return version;
  },
}));

vi.mock("../setup-auth.js", () => ({
  TelegramAuthManager: class {
    getTelegramWallet = mockAuthManager.getTelegramWallet;
    sendCode = mockAuthManager.sendCode;
    verifyCode = mockAuthManager.verifyCode;
    verifyPassword = mockAuthManager.verifyPassword;
    resendCode = mockAuthManager.resendCode;
    cancelSession = mockAuthManager.cancelSession;
  },
}));

vi.mock("../../utils/fetch.js", () => ({
  fetchWithTimeout: vi.fn(),
}));

vi.mock("../../config/providers.js", () => ({
  getSupportedProviders: vi.fn(() => [
    {
      id: "anthropic",
      displayName: "Anthropic (Claude)",
      credentialMode: "api-key",
      defaultModel: "claude-haiku-4-5-20251001",
      utilityModel: "claude-haiku-4-5-20251001",
      toolLimit: null,
      keyPrefix: "sk-ant-",
      consoleUrl: "https://console.anthropic.com/",
    },
    {
      id: "grok-build",
      displayName: "Grok Build (Auto)",
      credentialMode: "cli-auto",
      defaultModel: "grok-build",
      utilityModel: "grok-build",
      toolLimit: 128,
      keyPrefix: null,
      consoleUrl: "https://x.ai/cli",
    },
    {
      id: "gocoon",
      displayName: "Gocoon",
      credentialMode: "none",
      defaultModel: "auto",
      utilityModel: "auto",
      toolLimit: null,
      keyPrefix: null,
      consoleUrl: "",
    },
  ]),
  getProviderMetadata: vi.fn(() => ({
    id: "anthropic",
    displayName: "Anthropic (Claude)",
    defaultModel: "claude-haiku-4-5-20251001",
  })),
  validateApiKeyFormat: vi.fn(),
}));

vi.mock("fs", async () => {
  const actual = await vi.importActual<typeof import("fs")>("fs");
  return {
    ...actual,
    existsSync: vi.fn(() => false),
    readFileSync: vi.fn(() => ""),
    writeFileSync: vi.fn(),
    mkdirSync: vi.fn(),
  };
});

vi.mock("../../workspace/paths.js", () => ({
  TELETON_ROOT: "/tmp/teleton-test",
}));

vi.mock("../../utils/logger.js", () => ({
  createLogger: vi.fn(() => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  })),
}));

vi.mock("../../config/schema.js", () => ({
  ConfigSchema: { parse: vi.fn((v: unknown) => v) },
  DEFAULT_TOOL_RAG_ALWAYS_INCLUDE: ["journal_*", "workspace_*", "web_*"],
}));

vi.mock("../../constants/limits.js", () => ({
  TELEGRAM_MAX_MESSAGE_LENGTH: 4096,
}));

// ── Imports (after mocks) ───────────────────────────────────────────────────

import { createSetupRoutes } from "../routes/setup.js";
import { existsSync, readFileSync, writeFileSync } from "fs";
import {
  walletExists,
  getWalletAddress,
  generateWallet,
  importWallet,
  saveWallet,
} from "../../ton/wallet-service.js";
import { ensureWorkspace, isNewWorkspace } from "../../workspace/manager.js";
import { fetchWithTimeout } from "../../utils/fetch.js";
import {
  getSupportedProviders,
  getProviderMetadata,
  validateApiKeyFormat,
} from "../../config/providers.js";
import { ConfigSchema } from "../../config/schema.js";

// ── Helpers ─────────────────────────────────────────────────────────────────

function post(app: ReturnType<typeof createSetupRoutes>, path: string, body: unknown) {
  return app.request(path, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });
}

function del(app: ReturnType<typeof createSetupRoutes>, path: string, body?: unknown) {
  return app.request(path, {
    method: "DELETE",
    ...(body
      ? { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }
      : {}),
  });
}

// ── Test Suite ──────────────────────────────────────────────────────────────

describe("Setup API Routes", () => {
  let app: ReturnType<typeof createSetupRoutes>;

  beforeEach(() => {
    vi.resetAllMocks();
    // Re-establish default mock implementations after restoreAllMocks
    (walletExists as Mock).mockReturnValue(false);
    (getWalletAddress as Mock).mockReturnValue(null);
    (generateWallet as Mock).mockResolvedValue({ address: "UQB...default", mnemonic: [] });
    (importWallet as Mock).mockResolvedValue({ address: "UQB...imported" });
    (saveWallet as Mock).mockReturnValue(undefined);
    (ensureWorkspace as Mock).mockResolvedValue({
      root: "/tmp/teleton-test",
      workspace: "/tmp/teleton-test/workspace",
      identityPath: "/tmp/teleton-test/workspace/IDENTITY.md",
      configPath: "/tmp/teleton-test/config.yaml",
      sessionPath: "/tmp/teleton-test/telegram_session.txt",
    });
    (isNewWorkspace as Mock).mockReturnValue(true);
    (existsSync as Mock).mockReturnValue(false);
    (readFileSync as Mock).mockReturnValue("");
    (writeFileSync as Mock).mockReturnValue(undefined);
    (getSupportedProviders as Mock).mockReturnValue([
      {
        id: "anthropic",
        displayName: "Anthropic (Claude)",
        credentialMode: "api-key",
        defaultModel: "claude-haiku-4-5-20251001",
        utilityModel: "claude-haiku-4-5-20251001",
        toolLimit: null,
        keyPrefix: "sk-ant-",
        consoleUrl: "https://console.anthropic.com/",
      },
      {
        id: "grok-build",
        displayName: "Grok Build (Auto)",
        credentialMode: "cli-auto",
        defaultModel: "grok-build",
        utilityModel: "grok-build",
        toolLimit: 128,
        keyPrefix: null,
        consoleUrl: "https://x.ai/cli",
      },
      {
        id: "gocoon",
        displayName: "Gocoon",
        credentialMode: "none",
        defaultModel: "auto",
        utilityModel: "auto",
        toolLimit: null,
        keyPrefix: null,
        consoleUrl: "",
      },
    ]);
    (getProviderMetadata as Mock).mockReturnValue({
      id: "anthropic",
      displayName: "Anthropic (Claude)",
      defaultModel: "claude-haiku-4-5-20251001",
    });
    (validateApiKeyFormat as Mock).mockReturnValue(undefined);
    (ConfigSchema.parse as Mock).mockImplementation((v: unknown) => v);
    mockAuthManager.sendCode.mockReset();
    mockAuthManager.verifyCode.mockReset();
    mockAuthManager.verifyPassword.mockReset();
    mockAuthManager.resendCode.mockReset();
    mockAuthManager.cancelSession.mockReset();
    // Reset env vars
    delete process.env.TELETON_API_KEY;
    delete process.env.TELETON_TG_API_ID;
    delete process.env.TELETON_TG_API_HASH;
    delete process.env.TELETON_TG_PHONE;
    app = createSetupRoutes();
  });

  // ── GET /status ─────────────────────────────────────────────────────────

  describe("GET /status", () => {
    it("returns status with no workspace/wallet/session", async () => {
      (existsSync as Mock).mockReturnValue(false);
      (walletExists as Mock).mockReturnValue(false);
      (getWalletAddress as Mock).mockReturnValue(null);

      const res = await app.request("/status");
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.success).toBe(true);
      expect(data.data.workspaceExists).toBe(false);
      expect(data.data.walletExists).toBe(false);
      expect(data.data.walletAddress).toBeNull();
      expect(data.data.sessionExists).toBe(false);
    });

    it("returns status with existing workspace and wallet", async () => {
      (existsSync as Mock).mockReturnValue(true);
      (walletExists as Mock).mockReturnValue(true);
      (getWalletAddress as Mock).mockReturnValue("UQB...abc");

      const res = await app.request("/status");
      const data = await res.json();
      expect(data.data.workspaceExists).toBe(true);
      expect(data.data.walletExists).toBe(true);
      expect(data.data.walletAddress).toBe("UQB...abc");
      expect(data.data.sessionExists).toBe(true);
    });

    it("masks API key from env vars", async () => {
      process.env.TELETON_API_KEY = "sk-ant-api03-verylongkey1234567890";
      (existsSync as Mock).mockReturnValue(false);

      const res = await app.request("/status");
      const data = await res.json();
      expect(data.data.envVars.apiKey).toBe("sk-ant...7890");
      expect(data.data.envVars.apiKeyRaw).toBe(true);
    });

    it("returns null for missing env vars", async () => {
      (existsSync as Mock).mockReturnValue(false);

      const res = await app.request("/status");
      const data = await res.json();
      expect(data.data.envVars.apiKey).toBeNull();
      expect(data.data.envVars.apiKeyRaw).toBe(false);
      expect(data.data.envVars.telegramApiId).toBeNull();
      expect(data.data.envVars.telegramApiHash).toBeNull();
      expect(data.data.envVars.telegramPhone).toBeNull();
    });

    it("returns 500 on unexpected error", async () => {
      (walletExists as Mock).mockImplementation(() => {
        throw new Error("DB connection failed");
      });

      const res = await app.request("/status");
      expect(res.status).toBe(500);
      const data = await res.json();
      expect(data.success).toBe(false);
      expect(data.error).toBe("DB connection failed");
    });
  });

  // ── GET /providers ──────────────────────────────────────────────────────

  describe("GET /providers", () => {
    it("returns provider list with requiresApiKey flag", async () => {
      const res = await app.request("/providers");
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.success).toBe(true);
      expect(data.data).toHaveLength(3);
      expect(data.data[0].id).toBe("anthropic");
      expect(data.data[0].requiresApiKey).toBe(true);
      expect(data.data[1].id).toBe("grok-build");
      expect(data.data[1].requiresApiKey).toBe(false);
      expect(data.data[1].credentialMode).toBe("cli-auto");
      expect(data.data[2].id).toBe("gocoon");
      expect(data.data[2].requiresApiKey).toBe(false);
    });
  });

  // ── GET /models/:provider ───────────────────────────────────────────────

  describe("GET /models/:provider", () => {
    it("returns model catalog for known provider", async () => {
      const res = await app.request("/models/anthropic");
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.success).toBe(true);
      // Should include known models + Custom entry
      const custom = data.data.find((m: { value: string }) => m.value === "__custom__");
      expect(custom).toBeDefined();
      expect(custom.isCustom).toBe(true);
    });

    it("returns only Custom entry for unknown provider", async () => {
      const res = await app.request("/models/unknown_provider");
      const data = await res.json();
      expect(data.success).toBe(true);
      expect(data.data).toHaveLength(1);
      expect(data.data[0].value).toBe("__custom__");
    });
  });

  // ── POST /validate/api-key ──────────────────────────────────────────────

  describe("POST /validate/api-key", () => {
    it("returns valid when format passes", async () => {
      (validateApiKeyFormat as Mock).mockReturnValue(undefined);

      const res = await post(app, "/validate/api-key", {
        provider: "anthropic",
        apiKey: "sk-ant-api03-test",
      });
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.success).toBe(true);
      expect(data.data.valid).toBe(true);
      expect(data.data.error).toBeUndefined();
    });

    it("returns invalid when format fails", async () => {
      (validateApiKeyFormat as Mock).mockReturnValue("Invalid key prefix");

      const res = await post(app, "/validate/api-key", {
        provider: "anthropic",
        apiKey: "bad-key",
      });
      const data = await res.json();
      expect(data.data.valid).toBe(false);
      expect(data.data.error).toBe("Invalid key prefix");
    });

    it("returns 400 on malformed body", async () => {
      const res = await app.request("/validate/api-key", {
        method: "POST",
        body: "not json",
        headers: { "Content-Type": "application/json" },
      });
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.success).toBe(false);
    });
  });

  // ── POST /validate/bot-token ────────────────────────────────────────────

  describe("POST /validate/bot-token", () => {
    it("validates a correct bot token", async () => {
      (fetchWithTimeout as Mock).mockResolvedValue({
        json: () =>
          Promise.resolve({
            ok: true,
            result: { username: "test_bot", first_name: "Test Bot" },
          }),
      });

      const res = await post(app, "/validate/bot-token", { token: "123456:ABC-DEF" });
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.data.valid).toBe(true);
      expect(data.data.bot.username).toBe("test_bot");
    });

    it("returns invalid for token without colon", async () => {
      const res = await post(app, "/validate/bot-token", { token: "no-colon-here" });
      const data = await res.json();
      expect(data.data.valid).toBe(false);
      expect(data.data.error).toContain("Invalid format");
    });

    it("returns invalid for empty token", async () => {
      const res = await post(app, "/validate/bot-token", { token: "" });
      const data = await res.json();
      expect(data.data.valid).toBe(false);
    });

    it("returns invalid when Telegram API rejects token", async () => {
      (fetchWithTimeout as Mock).mockResolvedValue({
        json: () => Promise.resolve({ ok: false }),
      });

      const res = await post(app, "/validate/bot-token", { token: "123:bad" });
      const data = await res.json();
      expect(data.data.valid).toBe(false);
      expect(data.data.error).toContain("invalid");
    });

    it("handles network error gracefully", async () => {
      (fetchWithTimeout as Mock).mockRejectedValue(new Error("ECONNREFUSED"));

      const res = await post(app, "/validate/bot-token", { token: "123:token" });
      const data = await res.json();
      expect(data.data.valid).toBe(false);
      expect(data.data.networkError).toBe(true);
      expect(data.data.error).toContain("Could not reach");
    });
  });

  // ── POST /workspace/init ────────────────────────────────────────────────

  describe("POST /workspace/init", () => {
    it("creates workspace successfully", async () => {
      (existsSync as Mock).mockReturnValue(false);

      const res = await post(app, "/workspace/init", {});
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.success).toBe(true);
      expect(data.data.path).toBe("/tmp/teleton-test");
      expect(ensureWorkspace).toHaveBeenCalledWith({
        workspaceDir: undefined,
        ensureTemplates: true,
      });
    });

    it("substitutes agent name in IDENTITY.md", async () => {
      (existsSync as Mock).mockReturnValue(true);
      (readFileSync as Mock).mockReturnValue("I am [Your name - pick one or ask your human]");

      const res = await post(app, "/workspace/init", { agentName: "Tonny" });
      expect(res.status).toBe(200);
      expect(writeFileSync).toHaveBeenCalledWith(
        "/tmp/teleton-test/workspace/IDENTITY.md",
        "I am Tonny",
        "utf-8"
      );
    });

    it("skips agent name substitution when no name provided", async () => {
      (existsSync as Mock).mockReturnValue(true);

      const res = await post(app, "/workspace/init", {});
      expect(res.status).toBe(200);
      expect(readFileSync).not.toHaveBeenCalled();
    });

    it("returns 500 on workspace creation failure", async () => {
      (ensureWorkspace as Mock).mockRejectedValue(new Error("Permission denied"));

      const res = await post(app, "/workspace/init", {});
      expect(res.status).toBe(500);
      const data = await res.json();
      expect(data.success).toBe(false);
      expect(data.error).toBe("Permission denied");
    });
  });

  // ── GET /wallet/status ──────────────────────────────────────────────────

  describe("GET /wallet/status", () => {
    it("returns exists: false when no wallet", async () => {
      (walletExists as Mock).mockReturnValue(false);

      const res = await app.request("/wallet/status");
      const data = await res.json();
      expect(data.success).toBe(true);
      expect(data.data.exists).toBe(false);
      expect(data.data.address).toBeUndefined();
    });

    it("returns exists: true with address when wallet exists", async () => {
      (walletExists as Mock).mockReturnValue(true);
      (getWalletAddress as Mock).mockReturnValue("UQB...wallet");

      const res = await app.request("/wallet/status");
      const data = await res.json();
      expect(data.data.exists).toBe(true);
      expect(data.data.address).toBe("UQB...wallet");
    });
  });

  describe("POST /wallet/telegram", () => {
    it("uses only the authenticated account wallet's public details", async () => {
      const wallet = { address: "existing", publicKey: "ab".repeat(32) };
      mockAuthManager.getTelegramWallet.mockResolvedValueOnce(wallet);
      const res = await post(app, "/wallet/telegram", { authSessionId: "session" });
      expect(await res.json()).toEqual({
        success: true,
        data: { exists: true, address: "existing" },
      });
      expect(saveWallet).toHaveBeenCalledWith(
        expect.objectContaining({
          ...wallet,
          version: "tg",
          telegramAssociation: "linked",
          keySource: "telegram-wallet",
          mnemonic: [],
        })
      );
      expect(generateWallet).not.toHaveBeenCalled();
    });

    it("only offers creation for a confirmed empty account", async () => {
      mockAuthManager.getTelegramWallet.mockResolvedValueOnce(null);
      const res = await post(app, "/wallet/telegram", { authSessionId: "session" });
      expect(await res.json()).toEqual({ success: true, data: { exists: false } });
      mockAuthManager.getTelegramWallet.mockRejectedValueOnce(new Error("Unavailable"));
      const failed = await post(app, "/wallet/telegram", { authSessionId: "session" });
      expect(failed.status).toBe(400);
      expect(saveWallet).not.toHaveBeenCalled();
      expect(generateWallet).not.toHaveBeenCalled();
    });

    it("does not overwrite a wallet that appeared during login", async () => {
      (walletExists as Mock).mockReturnValue(true);
      mockAuthManager.getTelegramWallet.mockResolvedValueOnce({ address: "other" });
      expect((await post(app, "/wallet/telegram", { authSessionId: "session" })).status).toBe(409);
      expect(saveWallet).not.toHaveBeenCalled();
    });
  });

  // ── POST /wallet/generate ───────────────────────────────────────────────

  describe("POST /wallet/generate", () => {
    it.each([
      [{}, "w5r1"],
      [{ version: "tg" }, "tg"],
    ])("generates and saves a new wallet for %j", async (body, version) => {
      const mockWallet = {
        address: "UQB...new",
        mnemonic: Array(24).fill("word"),
      };
      (generateWallet as Mock).mockResolvedValue(mockWallet);

      const res = await post(app, "/wallet/generate", body);
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.success).toBe(true);
      expect(data.data.address).toBe("UQB...new");
      expect(data.data.mnemonic).toHaveLength(24);
      expect(generateWallet).toHaveBeenCalledWith(version);
      expect(saveWallet).toHaveBeenCalledWith(mockWallet);
    });

    it("returns 500 on generation failure", async () => {
      (generateWallet as Mock).mockRejectedValue(new Error("Crypto error"));

      const res = await post(app, "/wallet/generate", {});
      expect(res.status).toBe(500);
      const data = await res.json();
      expect(data.success).toBe(false);
      expect(data.error).toBe("Crypto error");
    });
  });

  // ── POST /wallet/import ─────────────────────────────────────────────────

  describe("POST /wallet/import", () => {
    it.each([
      [24, undefined, "w5r1"],
      [12, "tg", "tg"],
      [24, "tg", "tg"],
    ])("imports a %i-word mnemonic with wallet type %s", async (count, version, expected) => {
      const words = Array(count).fill("abandon");
      const mockWallet = { address: "UQB...imported" };
      (importWallet as Mock).mockResolvedValue(mockWallet);

      const res = await post(app, "/wallet/import", { mnemonic: words.join(" "), version });
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.success).toBe(true);
      expect(data.data.address).toBe("UQB...imported");
      expect(importWallet).toHaveBeenCalledWith(words, expected);
      expect(saveWallet).toHaveBeenCalledWith(mockWallet);
    });

    it("rejects mnemonic with wrong word count", async () => {
      const res = await post(app, "/wallet/import", { mnemonic: "one two three" });
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.success).toBe(false);
      expect(data.error).toContain("Expected 24 words");
      expect(data.error).toContain("got 3");
    });

    it("returns 400 when importWallet throws (invalid mnemonic)", async () => {
      const words = Array(24).fill("invalid");
      (importWallet as Mock).mockRejectedValue(
        new Error("Invalid mnemonic: words do not form a valid TON seed phrase")
      );

      const res = await post(app, "/wallet/import", { mnemonic: words.join(" ") });
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.success).toBe(false);
      expect(data.error).toContain("Invalid mnemonic");
    });
  });

  // ── POST /telegram/send-code ────────────────────────────────────────────

  describe("POST /telegram/send-code", () => {
    it("sends code successfully", async () => {
      mockAuthManager.sendCode.mockResolvedValue({
        authSessionId: "sess-123",
        codeViaApp: true,
        expiresAt: Date.now() + 300000,
      });

      const res = await post(app, "/telegram/send-code", {
        apiId: 12345,
        apiHash: "abcdef",
        phone: "+1234567890",
      });
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.success).toBe(true);
      expect(data.data.authSessionId).toBe("sess-123");
      expect(data.data.codeViaApp).toBe(true);
    });

    it("returns 400 when missing required fields", async () => {
      const res = await post(app, "/telegram/send-code", { apiId: 12345 });
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.success).toBe(false);
      expect(data.error).toContain("Missing");
    });

    it("returns 429 on rate limit (FloodWait)", async () => {
      mockAuthManager.sendCode.mockRejectedValue({ seconds: 30, message: "FLOOD" });

      const res = await post(app, "/telegram/send-code", {
        apiId: 12345,
        apiHash: "abcdef",
        phone: "+1234567890",
      });
      expect(res.status).toBe(429);
      const data = await res.json();
      expect(data.error).toContain("30 seconds");
    });

    it("returns 500 on generic error", async () => {
      mockAuthManager.sendCode.mockRejectedValue({
        errorMessage: "PHONE_NUMBER_INVALID",
        message: "Phone invalid",
      });

      const res = await post(app, "/telegram/send-code", {
        apiId: 12345,
        apiHash: "abcdef",
        phone: "+invalid",
      });
      expect(res.status).toBe(500);
      const data = await res.json();
      expect(data.error).toBe("PHONE_NUMBER_INVALID");
    });

    it("returns codeDelivery: fragment with fragmentUrl for +888 numbers", async () => {
      mockAuthManager.sendCode.mockResolvedValue({
        authSessionId: "sess-frag-1",
        codeDelivery: "fragment",
        fragmentUrl: "https://fragment.com/number/88812345678",
        codeLength: 5,
        expiresAt: Date.now() + 300000,
      });

      const res = await post(app, "/telegram/send-code", {
        apiId: 12345,
        apiHash: "abcdef",
        phone: "+88812345678",
      });
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.success).toBe(true);
      expect(data.data.codeDelivery).toBe("fragment");
      expect(data.data.fragmentUrl).toBe("https://fragment.com/number/88812345678");
      expect(data.data.authSessionId).toBe("sess-frag-1");
    });

    it("returns codeDelivery: app for Telegram app delivery", async () => {
      mockAuthManager.sendCode.mockResolvedValue({
        authSessionId: "sess-app-1",
        codeDelivery: "app",
        codeLength: 5,
        expiresAt: Date.now() + 300000,
      });

      const res = await post(app, "/telegram/send-code", {
        apiId: 12345,
        apiHash: "abcdef",
        phone: "+1234567890",
      });
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.data.codeDelivery).toBe("app");
      expect(data.data.fragmentUrl).toBeUndefined();
    });
  });

  // ── POST /telegram/verify-code ──────────────────────────────────────────

  describe("POST /telegram/verify-code", () => {
    it("verifies code successfully", async () => {
      mockAuthManager.verifyCode.mockResolvedValue({
        status: "authenticated",
        user: { id: 111, firstName: "Test" },
      });

      const res = await post(app, "/telegram/verify-code", {
        authSessionId: "sess-123",
        code: "12345",
      });
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.data.status).toBe("authenticated");
      expect(data.data.user.firstName).toBe("Test");
    });

    it("returns 2fa_required when password needed", async () => {
      mockAuthManager.verifyCode.mockResolvedValue({
        status: "2fa_required",
        passwordHint: "pets name",
      });

      const res = await post(app, "/telegram/verify-code", {
        authSessionId: "sess-123",
        code: "12345",
      });
      const data = await res.json();
      expect(data.data.status).toBe("2fa_required");
      expect(data.data.passwordHint).toBe("pets name");
    });

    it("returns 400 when missing fields", async () => {
      const res = await post(app, "/telegram/verify-code", { authSessionId: "sess-123" });
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain("Missing");
    });

    it("returns 429 on rate limit", async () => {
      mockAuthManager.verifyCode.mockRejectedValue({ seconds: 60 });

      const res = await post(app, "/telegram/verify-code", {
        authSessionId: "sess-123",
        code: "12345",
      });
      expect(res.status).toBe(429);
    });
  });

  // ── POST /telegram/verify-password ──────────────────────────────────────

  describe("POST /telegram/verify-password", () => {
    it("verifies password successfully", async () => {
      mockAuthManager.verifyPassword.mockResolvedValue({
        status: "authenticated",
        user: { id: 222, firstName: "User", username: "user222" },
      });

      const res = await post(app, "/telegram/verify-password", {
        authSessionId: "sess-123",
        password: "secret",
      });
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.data.status).toBe("authenticated");
      expect(data.data.user.username).toBe("user222");
    });

    it("returns 400 when missing fields", async () => {
      const res = await post(app, "/telegram/verify-password", {
        authSessionId: "sess-123",
      });
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain("Missing");
    });

    it("returns 429 on rate limit", async () => {
      mockAuthManager.verifyPassword.mockRejectedValue({ seconds: 120 });

      const res = await post(app, "/telegram/verify-password", {
        authSessionId: "sess-123",
        password: "wrong",
      });
      expect(res.status).toBe(429);
      const data = await res.json();
      expect(data.error).toContain("120 seconds");
    });

    it("returns 500 on generic error", async () => {
      mockAuthManager.verifyPassword.mockRejectedValue(new Error("Network error"));

      const res = await post(app, "/telegram/verify-password", {
        authSessionId: "sess-123",
        password: "test",
      });
      expect(res.status).toBe(500);
      const data = await res.json();
      expect(data.error).toBe("Network error");
    });
  });

  // ── POST /telegram/resend-code ──────────────────────────────────────────

  describe("POST /telegram/resend-code", () => {
    it("resends code successfully", async () => {
      mockAuthManager.resendCode.mockResolvedValue({ codeViaApp: false });

      const res = await post(app, "/telegram/resend-code", {
        authSessionId: "sess-123",
      });
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.success).toBe(true);
      expect(data.data.codeViaApp).toBe(false);
    });

    it("returns 400 when session expired or invalid", async () => {
      mockAuthManager.resendCode.mockResolvedValue(null);

      const res = await post(app, "/telegram/resend-code", {
        authSessionId: "expired-id",
      });
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain("expired");
    });

    it("returns 400 when missing authSessionId", async () => {
      const res = await post(app, "/telegram/resend-code", {});
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain("Missing");
    });

    it("returns 429 on rate limit", async () => {
      mockAuthManager.resendCode.mockRejectedValue({ seconds: 45 });

      const res = await post(app, "/telegram/resend-code", {
        authSessionId: "sess-123",
      });
      expect(res.status).toBe(429);
    });

    it("returns codeDelivery: fragment with fragmentUrl on resend", async () => {
      mockAuthManager.resendCode.mockResolvedValue({
        codeDelivery: "fragment",
        fragmentUrl: "https://fragment.com/number/88812345678",
        codeLength: 5,
      });

      const res = await post(app, "/telegram/resend-code", {
        authSessionId: "sess-frag-1",
      });
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.success).toBe(true);
      expect(data.data.codeDelivery).toBe("fragment");
      expect(data.data.fragmentUrl).toBe("https://fragment.com/number/88812345678");
    });
  });

  // ── DELETE /telegram/session ────────────────────────────────────────────

  describe("DELETE /telegram/session", () => {
    it("cancels session successfully", async () => {
      mockAuthManager.cancelSession.mockResolvedValue(undefined);

      const res = await del(app, "/telegram/session", { authSessionId: "sess-123" });
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.success).toBe(true);
      expect(mockAuthManager.cancelSession).toHaveBeenCalledWith("sess-123");
    });

    it("handles missing body gracefully (empty authSessionId)", async () => {
      mockAuthManager.cancelSession.mockResolvedValue(undefined);

      const res = await del(app, "/telegram/session");
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.success).toBe(true);
      expect(mockAuthManager.cancelSession).toHaveBeenCalledWith("");
    });

    it("returns 500 on cancelSession error", async () => {
      mockAuthManager.cancelSession.mockRejectedValue(new Error("disconnect failed"));

      const res = await del(app, "/telegram/session", { authSessionId: "sess-123" });
      expect(res.status).toBe(500);
      const data = await res.json();
      expect(data.success).toBe(false);
      expect(data.error).toBe("disconnect failed");
    });
  });

  // ── POST /config/save ──────────────────────────────────────────────────

  describe("POST /config/save", () => {
    const validInput = {
      agent: {
        provider: "anthropic",
        api_key: "sk-ant-api03-test",
        model: "claude-opus-4-6",
        max_agentic_iterations: 5,
      },
      telegram: {
        api_id: 12345,
        api_hash: "abcdef",
        phone: "+1234567890",
        owner_id: 999,
        dm_policy: "open",
        group_policy: "open",
        require_mention: true,
        bot_token: "123:ABC",
        bot_username: "testbot",
      },
    };

    it("saves valid config successfully", async () => {
      const res = await post(app, "/config/save", validInput);
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.success).toBe(true);
      expect(data.data.path).toBe("/tmp/teleton-test/config.yaml");
      expect(writeFileSync).toHaveBeenCalled();
      expect(ConfigSchema.parse).toHaveBeenCalled();
    });

    it("stores the selected coding mode while keeping admin-only scope", async () => {
      const res = await post(app, "/config/save", {
        ...validInput,
        capabilities: { exec: { mode: "yolo" } },
      });
      expect(res.status).toBe(200);
      expect(ConfigSchema.parse).toHaveBeenCalledWith(
        expect.objectContaining({
          capabilities: expect.objectContaining({
            exec: expect.objectContaining({ mode: "yolo", scope: "admin-only" }),
          }),
        })
      );
    });

    it("keeps the dashboard on the custom setup port", async () => {
      const res = await post(createSetupRoutes({ webuiPort: 7780 }), "/config/save", validInput);
      expect(res.status).toBe(200);
      const yaml = (writeFileSync as Mock).mock.calls[0][1] as string;
      expect(yaml).toContain("port: 7780");
      expect(yaml).toContain("http://localhost:7780");
    });

    it("keeps Telegram send tools out of the generated default tool context", async () => {
      await post(app, "/config/save", validInput);

      const yaml = (writeFileSync as Mock).mock.calls[0][1] as string;
      expect(yaml).not.toContain("telegram_send_message");
      expect(yaml).not.toContain("telegram_quote_reply");
      expect(yaml).not.toContain("telegram_send_photo");
      expect(yaml).toContain("journal_*");
      expect(yaml).toContain("workspace_*");
      expect(yaml).toContain("web_*");
    });

    it("includes gocoon config when provided", async () => {
      const input = {
        ...validInput,
        gocoon: { port: 10000 },
      };

      const res = await post(app, "/config/save", input);
      expect(res.status).toBe(200);

      // Check that writeFileSync was called with YAML containing gocoon
      const writeCall = (writeFileSync as Mock).mock.calls[0];
      expect(writeCall[1]).toContain("gocoon");
    });

    it("returns 400 on Zod validation failure", async () => {
      (ConfigSchema.parse as Mock).mockImplementation(() => {
        throw new Error("Validation failed: agent.provider is required");
      });

      const res = await post(app, "/config/save", validInput);
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.success).toBe(false);
      expect(data.error).toContain("Validation failed");
    });

    it("returns 400 on malformed JSON body", async () => {
      const res = await app.request("/config/save", {
        method: "POST",
        body: "not json",
        headers: { "Content-Type": "application/json" },
      });
      expect(res.status).toBe(400);
    });

    it("uses provider default model when none specified", async () => {
      const input = {
        ...validInput,
        agent: { ...validInput.agent, model: "" },
      };

      await post(app, "/config/save", input);

      const writeCall = (writeFileSync as Mock).mock.calls[0];
      // The model should fall back to providerMeta.defaultModel
      expect(writeCall[1]).toContain("claude-haiku-4-5-20251001");
    });

    it("writes config with restricted permissions (0o600)", async () => {
      await post(app, "/config/save", validInput);

      const writeCall = (writeFileSync as Mock).mock.calls[0];
      expect(writeCall[2]).toEqual({ encoding: "utf-8", mode: 0o600 });
    });

    it("rejects Grok Build when the local CLI session is unavailable", async () => {
      mockGrokCredentials.getApiKey.mockImplementationOnce(() => {
        throw new Error("No Grok Build credentials found. Run 'grok login' to authenticate.");
      });
      const input = {
        ...validInput,
        agent: { ...validInput.agent, provider: "grok-build", api_key: "", model: "grok-build" },
      };

      const res = await post(app, "/config/save", input);

      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain("grok login");
      expect(writeFileSync).not.toHaveBeenCalled();
    });
  });
});
