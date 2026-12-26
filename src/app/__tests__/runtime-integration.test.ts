import { afterAll, expect, it, vi } from "vitest";
import { rmSync } from "node:fs";

import { join } from "node:path";
import { createDepsAdapter } from "../../api/deps.js";
import { createConfigRoutes } from "../../webui/routes/config.js";
import { readRawConfig, writeRawConfig } from "../../config/configurable-keys.js";
import { configCommand } from "../../cli/commands/config.js";
import { TeletonApp } from "../../index.js";
import { HookRegistry } from "../../sdk/hooks/registry.js";
import { HeartbeatRunner } from "../../heartbeat.js";

const state = vi.hoisted(() => ({
  home: "",
  callback: vi.fn(),
  listeners: [] as ((event: unknown) => Promise<void>)[],
  connect: vi.fn(),
  disconnect: vi.fn(),
}));
vi.mock("../../workspace/paths.js", async (original) => {
  const { mkdtempSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const dir = mkdtempSync(tmpdir() + "/teleton-runtime-");
  state.home = dir;
  vi.stubEnv("TELETON_HOME", dir);
  return original();
});
vi.mock("../../telegram/factory.js", () => ({
  createBridge: ({ telegram }: any) => ({
    getMode: () => telegram.mode,
    connect: state.connect,
    disconnect: state.disconnect,
    getClient: () => ({ addCallbackQueryHandler: (fn: any) => state.listeners.push(fn) }),
    isAvailable: () => true,
    getOwnUserId: () => 1n,
    getUsername: () => "test",
    onNewMessage: vi.fn(),
    onServiceMessage: vi.fn(),
    getBot: () => ({ token: telegram.bot_token }),
    useMiddleware: vi.fn(),
    setCallbackHandler: vi.fn(),
    onGuestMessage: vi.fn(),
    startPolling: vi.fn(),
    syncCommands: vi.fn(),
  }),
}));
vi.mock("../../ton/wallet-service.js", async (orig) => ({
  ...(await orig<typeof import("../../ton/wallet-service.js")>()),
  getWalletAddress: () => null,
  shouldInitializeTelegramWallet: () => false,
}));
vi.mock("../../startup-maintenance.js", () => ({
  StartupMaintenance: class {
    run() {
      return { indexResult: { indexed: 0 }, ftsResult: { knowledge: 0 } };
    }
  },
}));
vi.mock("../../plugin-orchestrator.js", () => ({
  PluginOrchestrator: class {
    loadAll() {
      return {
        pluginNames: ["test"],
        hookRegistry: new HookRegistry(),
        externalModules: [{ name: "test", onCallbackQuery: state.callback }],
        toolCount: 0,
        dispose: vi.fn(),
      };
    }
  },
}));
vi.mock("../owner-info.js", () => ({ resolveOwnerInfo: vi.fn() }));
const path = join(state.home, "config.yaml");

afterAll(() => {
  rmSync(state.home, { recursive: true, force: true });
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});
it("keeps one callback across restarts, applies API changes and honors connection changes", async () => {
  writeRawConfig(
    {
      agent: {},
      embedding: { provider: "none" },
      telegram: { mode: "user", api_id: 1, api_hash: "test", phone: "test" },
      heartbeat: { enabled: true },
    },
    path
  );
  await configCommand("set", "telegram.admin_ids", "1,2", { config: path });
  expect(readRawConfig(path).telegram.admin_ids).toEqual([1, 2]);
  const app = new TeletonApp(path);
  const heartbeat = vi.spyOn(HeartbeatRunner.prototype, "start");
  const lifecycle = app.getLifecycle();
  try {
    await app.startAgentSubsystems();
    const routes = createConfigRoutes(
      createDepsAdapter({
        agent: app.getAgent(),
        configPath: path,
        config: app.getWebuiConfig(),
        ...app.getConfigBindings(),
      })
    );
    const response = await routes.request("/agent.temperature", {
      method: "PUT",
      body: JSON.stringify({ value: "0.3" }),
    });
    expect(response.status).toBe(200);
    expect(app.getAgent().getConfig().agent.temperature).toBe(0.3);
    expect(readRawConfig(path).agent.temperature).toBe(0.3);
    for (let i = 0; i < 3; i++) {
      await lifecycle.stop();
      heartbeat.mockClear();
      app.getConfigBindings().applyConfigKey("telegram.admin_ids", [3]);
      expect(heartbeat).not.toHaveBeenCalled();
      await lifecycle.start();
      expect(heartbeat).toHaveBeenCalledOnce();
    }
    for (const fn of state.listeners) await fn({ data: "test", userId: 1 });
    expect(state.callback).toHaveBeenCalledOnce();
    for (const token of ["test:first", "test:second"]) {
      await lifecycle.stop();
      const raw = readRawConfig(path);
      raw.telegram = { mode: "bot", owner_id: 1, bot_token: token };
      writeRawConfig(raw, path);
      await lifecycle.start();
      expect((app.getBridge() as any).getBot().token).toBe(token);
    }
    await lifecycle.stop();
    state.disconnect.mockClear();
    state.connect.mockRejectedValueOnce(new Error("offline"));
    await expect(lifecycle.start()).rejects.toThrow("offline");
    expect(state.disconnect).toHaveBeenCalledOnce();
    expect(lifecycle.getState()).toBe("stopped");
  } finally {
    await app.stopAgentSubsystems();
  }
});
