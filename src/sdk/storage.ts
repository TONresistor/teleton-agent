/**
 * Plugin KV storage — simple key-value persistence without SQL boilerplate.
 *
 * Uses the plugin's isolated SQLite DB with an auto-created `_kv` table.
 * Values are JSON-serialized. Optional TTL for auto-expiration.
 *
 * @example
 * ```typescript
 * sdk.storage.set("last_run", Date.now());
 * const ts = sdk.storage.get<number>("last_run");
 * sdk.storage.set("cache", data, { ttl: 300_000 }); // 5 min TTL
 * ```
 */

import type Database from "better-sqlite3";
import type { StorageSDK, StorageReadOnlyResult } from "@teleton-agent/sdk";
import { PluginSDKError } from "@teleton-agent/sdk";
import { getErrorMessage } from "../utils/errors.js";

const KV_TABLE = "_kv";
const CLEANUP_PROBABILITY = 0.05; // 5% chance per read to cleanup expired

function ensureTable(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ${KV_TABLE} (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      expires_at INTEGER
    )
  `);
}

export function createStorageSDK(db: Database.Database): StorageSDK {
  ensureTable(db);

  // Prepared statements (cached for performance)
  const stmtGet = db.prepare(`SELECT value, expires_at FROM ${KV_TABLE} WHERE key = ?`);
  const stmtSet = db.prepare(
    `INSERT OR REPLACE INTO ${KV_TABLE} (key, value, expires_at) VALUES (?, ?, ?)`
  );
  const stmtDel = db.prepare(`DELETE FROM ${KV_TABLE} WHERE key = ?`);
  const stmtClear = db.prepare(`DELETE FROM ${KV_TABLE}`);
  const stmtCleanup = db.prepare(
    `DELETE FROM ${KV_TABLE} WHERE expires_at IS NOT NULL AND expires_at <= ?`
  );

  function maybeCleanup(): void {
    if (Math.random() < CLEANUP_PROBABILITY) {
      stmtCleanup.run(Date.now());
    }
  }

  const readOnlyMany = (keys: readonly string[]): Record<string, StorageReadOnlyResult<unknown>> => {
    if (!Array.isArray(keys) || keys.some((key) => typeof key !== "string")) {
      throw new PluginSDKError("Read-only keys must be an array of strings", "INVALID_INPUT");
    }
    const uniqueKeys = [...new Set(keys)];
    if (uniqueKeys.length === 0) return {};
    const placeholders = uniqueKeys.map(() => "?").join(", ");
    const rows = db
      .prepare("SELECT key, value, expires_at FROM " + KV_TABLE + " WHERE key IN (" + placeholders + ")")
      .all(...uniqueKeys) as Array<{ key: string; value: string; expires_at: number | null }>;
    const byKey = new Map(rows.map((row) => [row.key, row]));
    const now = Date.now();
    const result = Object.create(null) as Record<string, StorageReadOnlyResult<unknown>>;
    for (const key of uniqueKeys) {
      const row = byKey.get(key);
      if (!row) {
        result[key] = { status: "MISSING", value: undefined, expiresAt: null };
      } else if (row.expires_at !== null && row.expires_at <= now) {
        result[key] = { status: "EXPIRED", value: undefined, expiresAt: row.expires_at };
      } else {
        let value: unknown;
        try {
          value = JSON.parse(row.value);
        } catch {
          value = row.value;
        }
        result[key] = { status: "FOUND", value, expiresAt: row.expires_at };
      }
    }
    return result;
  };

  return {
    getReadOnly<T>(key: string): StorageReadOnlyResult<T> {
      // Deliberately SELECT-only: unlike get(), this never runs probabilistic
      // cleanup and never deletes an individually expired row.
      return Object.freeze(readOnlyMany([key])[key]) as StorageReadOnlyResult<T>;
    },

    getReadOnlyMany(keys: readonly string[]): Readonly<Record<string, StorageReadOnlyResult<unknown>>> {
      // One SELECT gives callers a consistent point-in-time key snapshot.
      // Freeze the map and result envelopes; parsed JSON payloads remain ordinary values.
      const snapshot = readOnlyMany(keys);
      for (const result of Object.values(snapshot)) Object.freeze(result);
      return Object.freeze(snapshot);
    },

    get<T>(key: string): T | undefined {
      maybeCleanup();
      const row = stmtGet.get(key) as { value: string; expires_at: number | null } | undefined;
      if (!row) return undefined;
      if (row.expires_at !== null && row.expires_at <= Date.now()) {
        stmtDel.run(key);
        return undefined;
      }
      try {
        return JSON.parse(row.value) as T;
      } catch {
        return row.value as unknown as T;
      }
    },

    set<T>(key: string, value: T, opts?: { ttl?: number }): void {
      if (opts?.ttl !== undefined && (!Number.isFinite(opts.ttl) || opts.ttl < 0)) {
        throw new PluginSDKError("TTL must be a finite non-negative number", "INVALID_INPUT");
      }
      if (value === undefined) {
        throw new PluginSDKError("Cannot store undefined value", "OPERATION_FAILED");
      }
      let serialized: string;
      try {
        serialized = JSON.stringify(value);
        if (serialized === undefined) throw new Error("Value is not JSON-serializable");
      } catch (error) {
        throw new PluginSDKError(
          `Failed to serialize value: ${getErrorMessage(error)}`,
          "OPERATION_FAILED"
        );
      }
      const expiresAt = opts?.ttl === undefined ? null : Date.now() + opts.ttl;
      stmtSet.run(key, serialized, expiresAt);
    },

    delete(key: string): boolean {
      const result = stmtDel.run(key);
      return result.changes > 0;
    },

    has(key: string): boolean {
      const row = stmtGet.get(key) as { value: string; expires_at: number | null } | undefined;
      if (!row) return false;
      if (row.expires_at !== null && row.expires_at <= Date.now()) {
        stmtDel.run(key);
        return false;
      }
      return true;
    },

    clear(): void {
      stmtClear.run();
    },
  };
}
