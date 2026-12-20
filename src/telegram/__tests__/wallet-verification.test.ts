import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { mkdirSync, rmSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Api, type TelegramClient } from "telegram";
import { Type } from "@sinclair/typebox";
import { sign, signVerify } from "@ton/crypto";
import { toLong } from "../../utils/gramjs-bigint.js";
const root = vi.hoisted(() => `/tmp/telegram-wallet-verification-${process.pid}`);
vi.mock("../../workspace/paths.js", () => ({ TELETON_ROOT: root }));
import {
  generateWallet,
  hasTelegramWalletSigningKeys,
  getKeyPair,
  saveWallet,
  isTelegramWalletEnabled,
  loadWallet,
} from "../../ton/wallet-service.js";
import { deriveTelegramWalletKeys } from "../wallet-protocol.js";
import { TelegramWalletBootstrap } from "../wallet-bootstrap.js";
import { ToolRegistry } from "../../agent/tools/registry.js";
import type { ToolContext } from "../../agent/tools/types.js";
let controller: TelegramWalletBootstrap | undefined;
beforeEach(() => {
  vi.stubEnv("XDG_STATE_HOME", root + "-state");
  vi.stubEnv("TELETON_WALLET_KEY_FILE", undefined);
  vi.stubEnv("CREDENTIALS_DIRECTORY", undefined);
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
});
afterEach(() => {
  controller?.stop();
  controller = undefined;
  rmSync(root, { recursive: true, force: true });
  rmSync(root + "-state", { recursive: true, force: true });
  vi.unstubAllEnvs();
});
describe("real registry with runtime wallet verification", () => {
  it.each([true, false])(
    "requires fresh Telegram wallet state before enabling admin tools (matches old=%s)",
    async (matches) => {
      const primary = await generateWallet();
      const seeds = deriveTelegramWalletKeys(Buffer.from(primary.mnemonic.join(" ")));
      const legacy = {
        ...primary,
        keySource: "telegram-wallet" as const,
        mnemonic: [],
        telegramAssociation: "linked" as const,
      };
      saveWallet(legacy);
      writeFileSync(
        join(root, "wallet.json"),
        JSON.stringify({
          ...legacy,
          anchorSeed: seeds.anchorSeed.toString("hex"),
          signingSeed: seeds.signingSeed.toString("hex"),
        })
      );
      const keyFile = join(root, "telegram-wallet.json");
      writeFileSync(
        keyFile,
        JSON.stringify({
          scheme: "telegram-rotation",
          walletId: primary.walletId,
          anchorSeed: seeds.anchorSeed.toString("hex"),
          signingSeed: seeds.signingSeed.toString("hex"),
        }),
        { mode: 0o600 }
      );
      const original = readFileSync(keyFile, "utf8");
      let release!: (state: Api.WalletState) => void;
      const response = new Promise<Api.WalletState>((resolve) => {
        release = resolve;
      });
      const invoke = vi.fn((_request: Api.AnyRequest) => response);
      const client = {
        invoke,
        sendMessage: vi.fn(async () => ({ id: 1 })),
      } as unknown as TelegramClient;
      controller = new TelegramWalletBootstrap(client, 42);
      const registry = new ToolRegistry("user"),
        execute = vi.fn(async () => ({ success: true }));
      registry.register(
        { name: "telegram_wallet_get_state", description: "state", parameters: Type.Object({}) },
        execute,
        "admin-only",
        "user"
      );
      const context = {
        senderId: 42,
        isGroup: false,
        config: { telegram: { admin_ids: [42] } },
      } as unknown as ToolContext;
      const call = {
        type: "toolCall" as const,
        id: "check",
        name: "telegram_wallet_get_state",
        arguments: {},
      };
      const running = controller.start();
      expect(isTelegramWalletEnabled()).toBe(false);
      expect(hasTelegramWalletSigningKeys()).toBe(false);
      expect(registry.getForContext(false, null, "dm", true, 42)).toEqual([]);
      expect((await registry.execute(call, context)).success).toBe(false);
      expect(execute).not.toHaveBeenCalled();
      release(
        new Api.WalletState({
          address: primary.address,
          publicKey: Buffer.from(matches ? primary.publicKey : "00".repeat(32), "hex"),
          balance: toLong(0),
        })
      );
      await running;
      expect(isTelegramWalletEnabled()).toBe(true);
      expect(controller.status).toBe(matches ? "ready" : "linked");
      expect(hasTelegramWalletSigningKeys()).toBe(matches);
      const stored = JSON.parse(readFileSync(join(root, "wallet.json"), "utf8"));
      expect(stored).not.toHaveProperty("anchorSeed");
      expect(stored).not.toHaveProperty("signingSeed");
      expect(stored.telegramVault).toBe(matches ? true : undefined);
      expect(readdirSync(join(root, "telegram-wallet-vault"))).toHaveLength(1);
      expect(loadWallet()?.publicKey).toBe(matches ? primary.publicKey : "00".repeat(32));
      expect(registry.getForContext(false, null, "dm", true, 42)).toHaveLength(1);
      expect((await registry.execute(call, context)).success).toBe(true);
      expect(invoke).toHaveBeenCalledTimes(1);
      expect(readFileSync(keyFile, "utf8")).toBe(original);
      controller.stop();
      expect(hasTelegramWalletSigningKeys()).toBe(false);
      expect(isTelegramWalletEnabled()).toBe(false);
      expect((await registry.execute(call, context)).success).toBe(false);

      // The encrypted legacy material stays available if Telegram returns to this wallet.
      invoke.mockClear();
      invoke.mockResolvedValue(
        new Api.WalletState({
          address: primary.address,
          publicKey: Buffer.from(primary.publicKey, "hex"),
          balance: toLong(0),
        })
      );
      controller = new TelegramWalletBootstrap(client, 42);
      await controller.start();
      expect(controller.status).toBe("ready");
      const signer = (await getKeyPair())!;
      const payload = Buffer.from("local signing check");
      expect(
        signVerify(payload, sign(payload, signer.secretKey), Buffer.from(primary.publicKey, "hex"))
      ).toBe(true);
      expect(invoke.mock.calls.map(([request]) => request.className)).toEqual([
        "wallet.GetState",
        "wallet.GetState",
      ]);
      expect(client.sendMessage).not.toHaveBeenCalled();
    }
  );

  it.each(["missing key", "altered ciphertext"])(
    "keeps the wallet readable and refuses to sign with %s",
    async (failure) => {
      const wallet = await generateWallet();
      saveWallet({ ...wallet, keySource: "telegram-wallet", telegramAssociation: "linked" });
      if (failure === "missing key") {
        rmSync(root + "-state", { recursive: true });
      } else {
        const directory = join(root, "telegram-wallet-vault");
        const path = join(directory, readdirSync(directory)[0]);
        const record = JSON.parse(readFileSync(path, "utf8"));
        record.ciphertext = (record.ciphertext[0] === "0" ? "1" : "0") + record.ciphertext.slice(1);
        writeFileSync(path, JSON.stringify(record));
      }
      const state = new Api.WalletState({
        address: wallet.address,
        publicKey: Buffer.from(wallet.publicKey, "hex"),
        balance: toLong(0),
        canExportPhrase: true,
      });
      const invoke = vi.fn(async (_request: Api.AnyRequest) => state);
      const client = { invoke, sendMessage: vi.fn() } as unknown as TelegramClient;
      controller = new TelegramWalletBootstrap(client, 42);
      await controller.start();
      expect(controller.status).toBe("blocked");
      expect(isTelegramWalletEnabled()).toBe(true);
      expect(hasTelegramWalletSigningKeys()).toBe(false);
      await expect(getKeyPair()).rejects.toThrow("WALLET_VAULT_");
      expect(invoke.mock.calls.every(([request]) => request instanceof Api.wallet.GetState)).toBe(
        true
      );
      expect(client.sendMessage).not.toHaveBeenCalled();
    }
  );

  it("preserves a legacy pending phrase if migration fails before association", async () => {
    const wallet = await generateWallet();
    saveWallet({ ...wallet, mnemonic: [] });
    const path = join(root, "wallet.json");
    const legacy = JSON.stringify(wallet);
    writeFileSync(path, legacy);
    vi.stubEnv("TELETON_WALLET_KEY_FILE", join(root + "-state", "missing"));
    const client = {
      invoke: vi.fn(),
      getSender: vi.fn(),
      sendMessage: vi.fn(),
    } as unknown as TelegramClient;
    controller = new TelegramWalletBootstrap(client, 42);
    await controller.start();
    expect(controller.status).toBe("blocked");
    expect(client.invoke).not.toHaveBeenCalled();
    expect(client.getSender).not.toHaveBeenCalled();
    expect(readFileSync(path, "utf8")).toBe(legacy);
  });
});
