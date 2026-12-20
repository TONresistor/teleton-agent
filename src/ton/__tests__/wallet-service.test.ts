import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import {
  existsSync,
  mkdirSync,
  rmSync,
  readFileSync,
  writeFileSync,
  readdirSync,
  statSync,
} from "node:fs";
import { join } from "node:path";
import { WalletContractV5R1 } from "@ton/ton";
const root = vi.hoisted(() => `/tmp/teleton-wallet-service-${process.pid}`);
vi.mock("../../workspace/paths.js", () => ({ TELETON_ROOT: root }));
import {
  generateWallet,
  saveWallet,
  loadWallet,
  getKeyPair,
  createWalletContract,
  getHighloadKeyPair,
  importWallet,
  isTelegramWalletEnabled,
  setTelegramWalletVerification,
  clearTelegramWalletVerification,
} from "../wallet-service.js";
import { NativeTelegramWallet } from "../../telegram/wallet-protocol.js";
beforeEach(() => {
  vi.stubEnv("XDG_STATE_HOME", root + "-state");
  vi.stubEnv("TELETON_WALLET_KEY_FILE", undefined);
  vi.stubEnv("CREDENTIALS_DIRECTORY", undefined);
  clearTelegramWalletVerification();
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(root + "-state", { recursive: true, force: true });
  vi.unstubAllEnvs();
});
describe("wallet type compatibility", () => {
  it("creates TgWallet by default, restores its phrase and uses its anchor address", async () => {
    const wallet = await generateWallet();
    saveWallet(wallet);
    expect(loadWallet()?.version).toBe("tg");
    const stored = readFileSync(join(root, "wallet.json"), "utf8");
    expect(stored).not.toContain(wallet.mnemonic.join(" "));
    expect(JSON.parse(stored)).toMatchObject({ mnemonic: [], telegramVault: true });
    const vaultDir = join(root, "telegram-wallet-vault");
    const vaultFile = join(vaultDir, readdirSync(vaultDir)[0]);
    expect(readFileSync(vaultFile, "utf8")).not.toContain(wallet.mnemonic.join(" "));
    expect(statSync(vaultFile).mode & 0o777).toBe(0o600);
    const keyDir = join(root + "-state", "teleton", "wallet-keys");
    expect(statSync(join(keyDir, readdirSync(keyDir)[0])).mode & 0o777).toBe(0o600);
    expect(isTelegramWalletEnabled()).toBe(false);
    saveWallet({ ...wallet, telegramAssociation: "linked" });
    expect(isTelegramWalletEnabled()).toBe(false);
    expect(setTelegramWalletVerification(wallet.address, wallet.publicKey)).toBe(true);
    expect(isTelegramWalletEnabled()).toBe(true);
    expect((await importWallet(wallet.mnemonic, "tg")).address).toBe(wallet.address);
    const keys = (await getKeyPair())!;
    const contract = createWalletContract(keys);
    expect(contract).toBeInstanceOf(NativeTelegramWallet);
    expect(contract.address.toString({ bounceable: false })).toBe(wallet.address);
    expect(keys.publicKey.toString("hex")).toBe(wallet.publicKey);
  });
  it("uses a service credential for both vault writes and reads", async () => {
    const credentials = join(root + "-state", "credentials");
    mkdirSync(credentials, { recursive: true, mode: 0o700 });
    writeFileSync(join(credentials, "teleton-wallet-key"), Buffer.alloc(32, 7), { mode: 0o400 });
    vi.stubEnv("CREDENTIALS_DIRECTORY", credentials);
    const wallet = await generateWallet();
    saveWallet(wallet);
    expect(existsSync(join(root + "-state", "teleton", "wallet-keys"))).toBe(false);
    expect((await getKeyPair())?.publicKey.toString("hex")).toBe(wallet.publicKey);
    vi.stubEnv("CREDENTIALS_DIRECTORY", undefined);
    await expect(getKeyPair()).rejects.toThrow("WALLET_VAULT_KEY_UNAVAILABLE");
    expect(existsSync(join(root + "-state", "teleton", "wallet-keys"))).toBe(false);
  });
  it("keeps existing V5R1 addresses and preserves their Highload key on a switch", async () => {
    const original = await generateWallet("w5r1");
    saveWallet(original);
    expect(isTelegramWalletEnabled()).toBe(false);
    const oldKeys = (await getKeyPair())!;
    expect(createWalletContract(oldKeys)).toBeInstanceOf(WalletContractV5R1);
    saveWallet(await generateWallet());
    expect(JSON.parse(readFileSync(join(root, "wallet-highload-legacy.json"), "utf8"))).toEqual(
      original
    );
    expect((await getHighloadKeyPair())!.publicKey).toEqual(oldKeys.publicKey);
    expect((await getKeyPair())!.publicKey).not.toEqual(oldKeys.publicKey);
  });
  it("requires live verification even for an old TgWallet without a status", async () => {
    const wallet = await generateWallet();
    saveWallet({ ...wallet, telegramAssociation: undefined });
    expect(isTelegramWalletEnabled()).toBe(false);
    expect(setTelegramWalletVerification(wallet.address, "00".repeat(32))).toBe(false);
    expect(setTelegramWalletVerification((await generateWallet()).address, wallet.publicKey)).toBe(
      false
    );
    expect(isTelegramWalletEnabled()).toBe(false);
    expect(setTelegramWalletVerification(wallet.address, wallet.publicKey)).toBe(true);
    expect(isTelegramWalletEnabled()).toBe(true);
    clearTelegramWalletVerification();
    expect(isTelegramWalletEnabled()).toBe(false);
  });
  it("revokes verification when saving or selecting another wallet", async () => {
    const wallet = await generateWallet();
    saveWallet({ ...wallet, telegramAssociation: "linked" });
    setTelegramWalletVerification(wallet.address, wallet.publicKey);
    saveWallet({ ...wallet, telegramAssociation: "linked" });
    expect(isTelegramWalletEnabled()).toBe(false);
    setTelegramWalletVerification(wallet.address, wallet.publicKey);
    saveWallet(await generateWallet("w5r1"));
    expect(isTelegramWalletEnabled()).toBe(false);
  });
  it("ignores a foreign signer file while the Telegram wallet is locked", async () => {
    const wallet = await generateWallet();
    saveWallet({ ...wallet, keySource: "telegram-wallet", mnemonic: [] });
    const seed = Buffer.alloc(32, 5).toString("hex");
    writeFileSync(
      join(root, "telegram-wallet.json"),
      JSON.stringify({ scheme: "telegram-rotation", anchorSeed: seed, signingSeed: seed })
    );
    await expect(getKeyPair()).rejects.toThrow("signing is locked");
  });
});
