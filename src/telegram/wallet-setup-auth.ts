import { Address } from "@ton/core";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import type { TelegramClient } from "telegram";
import type { WalletData } from "../ton/wallet-service.js";

const TTL_MS = 5 * 60_000;

function sessionFingerprint(client: TelegramClient): string | undefined {
  const key = client.session?.authKey?.getKey();
  return key?.length ? createHash("sha256").update(key).digest("hex") : undefined;
}

function walletIdentity(wallet: WalletData | null): string | undefined {
  if (wallet?.version !== "tg") return undefined;
  try {
    return JSON.stringify([
      Address.parse(wallet.address).toRawString(),
      wallet.publicKey.toLowerCase(),
    ]);
  } catch {
    return undefined;
  }
}

export function captureWalletSetupPassword(client: TelegramClient, password: string) {
  const session = sessionFingerprint(client);
  if (!session || !password || Buffer.byteLength(password) > 4096) return undefined;
  const key = randomBytes(32);
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  const ciphertext = Buffer.concat([cipher.update(password, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  const expiresAt = Date.now() + TTL_MS;
  let discarded = false;
  const timer = setTimeout(discard, TTL_MS);
  timer.unref();

  function discard() {
    discarded = true;
    clearTimeout(timer);
    key.fill(0);
    ciphertext.fill(0);
  }
  function matches(candidate: TelegramClient) {
    return !discarded && Date.now() < expiresAt && sessionFingerprint(candidate) === session;
  }
  return {
    discard,
    matches,
    take(candidate: TelegramClient): Buffer | undefined {
      if (!matches(candidate)) return undefined;
      try {
        const decipher = createDecipheriv("aes-256-gcm", key, nonce);
        decipher.setAuthTag(tag);
        const password = decipher.update(ciphertext);
        try {
          decipher.final();
          return password;
        } catch {
          password.fill(0);
          return undefined;
        }
      } finally {
        discard();
      }
    },
  };
}

export type WalletSetupPassword = NonNullable<ReturnType<typeof captureWalletSetupPassword>>;
let pending: { identity: string; password: WalletSetupPassword } | undefined;

export function stageWalletSetupPassword(password: WalletSetupPassword, wallet: WalletData | null) {
  pending?.password.discard();
  pending = undefined;
  const identity = walletIdentity(wallet);
  if (identity) pending = { identity, password };
  else password.discard();
}

export function hasWalletSetupPassword(client: TelegramClient, wallet: WalletData | null): boolean {
  return (
    !!pending && pending.identity === walletIdentity(wallet) && pending.password.matches(client)
  );
}

export function takeWalletSetupPassword(client: TelegramClient, wallet: WalletData | null) {
  if (!pending || !hasWalletSetupPassword(client, wallet)) return undefined;
  const { password } = pending;
  pending = undefined;
  return password.take(client);
}

export function discardWalletSetupPassword(client: TelegramClient) {
  if (!pending?.password.matches(client)) return;
  pending.password.discard();
  pending = undefined;
}
