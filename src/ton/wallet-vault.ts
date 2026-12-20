import { Address } from "@ton/core";
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  linkSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, relative, sep } from "node:path";
import { writePrivateFileAtomic } from "../utils/atomic-file.js";
import { TELETON_ROOT } from "../workspace/paths.js";

type WalletIdentity = { address: string; publicKey: string };
export type WalletVaultSecret = { kind: "phrase" | "seeds"; bytes: Buffer };
const vaultDir = join(TELETON_ROOT, "telegram-wallet-vault");
const credentialName = "teleton-wallet-key";
const algorithm = "aes-256-gcm";
const tagLength = 16;

function isFsError(error: unknown, code: string): boolean {
  return (error as NodeJS.ErrnoException)?.code === code;
}

function record(identity: WalletIdentity) {
  const aad = Buffer.from(
    JSON.stringify([
      "teleton-tgwallet",
      1,
      Address.parse(identity.address).toRawString(),
      identity.publicKey.toLowerCase(),
    ])
  );
  return { aad, path: join(vaultDir, createHash("sha256").update(aad).digest("hex") + ".json") };
}

function readKey(path: string): Buffer {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || (stat.mode & 0o077) !== 0 || ![32, 64, 65].includes(stat.size))
      throw new Error("WALLET_VAULT_KEY_INVALID");
    const bytes = readFileSync(fd);
    if (bytes.length === 32) return bytes;
    try {
      const hex = bytes.toString("utf8");
      if (!/^[0-9a-f]{64}\n?$/i.test(hex)) throw new Error("WALLET_VAULT_KEY_INVALID");
      return Buffer.from(hex.trimEnd(), "hex");
    } finally {
      bytes.fill(0);
    }
  } finally {
    closeSync(fd);
  }
}

function assertOutsideDataDir(path: string, root: string): void {
  const rel = relative(root, path);
  if (!rel || (rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel)))
    throw new Error("WALLET_VAULT_KEY_INSIDE_DATA_DIR");
}

function getKey(create: boolean): Buffer {
  try {
    const root = realpathSync(TELETON_ROOT);
    const credential =
      process.env.CREDENTIALS_DIRECTORY && join(process.env.CREDENTIALS_DIRECTORY, credentialName);
    const configured =
      process.env.TELETON_WALLET_KEY_FILE ||
      (credential && existsSync(credential) ? credential : undefined);
    if (configured) {
      const path = realpathSync(configured);
      assertOutsideDataDir(path, root);
      return readKey(path);
    }

    const state = process.env.XDG_STATE_HOME;
    const keyDir = join(
      state && isAbsolute(state) ? state : join(homedir(), ".local", "state"),
      "teleton",
      "wallet-keys"
    );
    assertOutsideDataDir(keyDir, root);
    if (create) mkdirSync(keyDir, { recursive: true, mode: 0o700 });
    const directory = realpathSync(keyDir);
    assertOutsideDataDir(directory, root);
    if ((statSync(directory).mode & 0o077) !== 0) throw new Error("WALLET_VAULT_KEY_INVALID");
    const path = join(directory, createHash("sha256").update(root).digest("hex") + ".key");
    try {
      return readKey(path);
    } catch (error) {
      if (!create || !isFsError(error, "ENOENT") || readdirSync(vaultDir).length !== 0) throw error;
    }

    const temporary = join(directory, "." + randomUUID());
    const key = randomBytes(32);
    try {
      writePrivateFileAtomic(temporary, key.toString("hex"), 0o600);
      try {
        // Publish the fully written key without replacing a concurrent setup's key.
        linkSync(temporary, path);
      } catch (error) {
        if (!isFsError(error, "EEXIST")) throw error;
      }
      return readKey(path);
    } finally {
      key.fill(0);
      rmSync(temporary, { force: true });
    }
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("WALLET_VAULT_")) throw error;
    throw new Error("WALLET_VAULT_KEY_UNAVAILABLE");
  }
}

function openSecret(path: string, key: Buffer, aad: Buffer): WalletVaultSecret {
  let clear: Buffer | undefined;
  try {
    const { version, iv, tag, ciphertext } = JSON.parse(readFileSync(path, "utf8"));
    if (
      version !== 1 ||
      typeof iv !== "string" ||
      !/^[0-9a-f]{24}$/.test(iv) ||
      typeof tag !== "string" ||
      !/^[0-9a-f]{32}$/.test(tag) ||
      typeof ciphertext !== "string" ||
      !/^(?:[0-9a-f]{2}){2,1025}$/.test(ciphertext)
    )
      throw new Error();
    const decipher = createDecipheriv(algorithm, key, Buffer.from(iv, "hex"), {
      authTagLength: tagLength,
    });
    decipher.setAAD(aad);
    decipher.setAuthTag(Buffer.from(tag, "hex"));
    clear = decipher.update(Buffer.from(ciphertext, "hex"));
    decipher.final();
    if (clear[0] === 1) return { kind: "phrase", bytes: Buffer.from(clear.subarray(1)) };
    if (clear[0] === 2 && clear.length === 65)
      return { kind: "seeds", bytes: Buffer.from(clear.subarray(1)) };
    throw new Error();
  } catch {
    throw new Error("WALLET_VAULT_RECORD_INVALID");
  } finally {
    clear?.fill(0);
  }
}

export function readWalletVault(identity: WalletIdentity): WalletVaultSecret | undefined {
  const { path, aad } = record(identity);
  if (!existsSync(path)) return undefined;
  const key = getKey(false);
  try {
    return openSecret(path, key, aad);
  } finally {
    key.fill(0);
  }
}

export function writeWalletVault(identity: WalletIdentity, secret: WalletVaultSecret): void {
  const { path, aad } = record(identity);
  mkdirSync(vaultDir, { recursive: true, mode: 0o700 });
  const key = getKey(true);
  const clear = Buffer.concat([Buffer.from([secret.kind === "phrase" ? 1 : 2]), secret.bytes]);
  // Verify a staged record before replacing the one already on disk.
  const staging = join(vaultDir, "." + randomUUID());
  try {
    const iv = randomBytes(12);
    const cipher = createCipheriv(algorithm, key, iv, { authTagLength: tagLength });
    cipher.setAAD(aad);
    const ciphertext = Buffer.concat([cipher.update(clear), cipher.final()]);
    const value = JSON.stringify({
      version: 1,
      iv: iv.toString("hex"),
      tag: cipher.getAuthTag().toString("hex"),
      ciphertext: ciphertext.toString("hex"),
    });
    writePrivateFileAtomic(staging, value, 0o600);
    const check = openSecret(staging, key, aad);
    try {
      if (check.kind !== secret.kind || !check.bytes.equals(secret.bytes))
        throw new Error("WALLET_VAULT_RECORD_INVALID");
    } finally {
      check.bytes.fill(0);
    }
    renameSync(staging, path);
  } finally {
    clear.fill(0);
    key.fill(0);
    rmSync(staging, { force: true });
  }
}
