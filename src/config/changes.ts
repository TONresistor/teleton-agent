import type { Config } from "./schema.js";
import {
  CONFIGURABLE_KEYS,
  deleteNestedValue,
  getNestedValue,
  readConfigSnapshot,
  setNestedValue,
  writeRawConfig,
} from "./configurable-keys.js";

export interface ConfigOwner {
  configPath: string;
  agent: { getConfig(): Config };
  reloadConfig?: () => Config;
  applyConfigKey?: (key: string, value: unknown) => void;
}

export function parseConfigValue(key: string, input: unknown): unknown {
  const meta = CONFIGURABLE_KEYS[key];
  const parse = (value: string) => {
    const error = meta.validate(value);
    if (error) throw new Error(`Invalid value for ${key}: ${error}`);
    return meta.parse(value);
  };
  if (meta.type === "array") {
    if (!Array.isArray(input)) throw new Error("Value must be an array for array keys");
    return input.map((item) => parse(String(item)));
  }
  if (typeof input !== "string") throw new Error("Missing or invalid 'value' field");
  return parse(input);
}

export function setConfigValue(target: Record<string, unknown>, key: string, value: unknown): void {
  if (value === undefined) deleteNestedValue(target, key);
  else setNestedValue(target, key, value);
}

// Prepare a copy so neither a rejected value nor a failed write mutates live settings.
export function saveConfigChanges(
  owner: ConfigOwner,
  changes: Record<string, unknown>,
  onApply?: (key: string, value: unknown) => void
): void {
  const snapshot = readConfigSnapshot(owner.configPath);
  const candidate = snapshot.raw;
  const ownerId = changes["telegram.owner_id"];
  if (typeof ownerId === "number") {
    const ids: number[] = candidate.telegram?.admin_ids ?? [];
    if (!ids.includes(ownerId)) changes = { ...changes, "telegram.admin_ids": [...ids, ownerId] };
  }
  for (const [key, value] of Object.entries(changes)) setConfigValue(candidate, key, value);
  const keys = Object.keys(changes).filter(
    (key) => CONFIGURABLE_KEYS[key]?.hotReload !== "restart"
  );
  if (!keys.length) return writeRawConfig(candidate, owner.configPath);

  commitConfigUpdate(owner, snapshot, keys, () => owner.reloadConfig?.() ?? candidate, onApply);
}

/** Apply only the requested live keys. Restart-only changes stay on disk. */
export function commitConfigUpdate(
  owner: ConfigOwner,
  snapshot: ReturnType<typeof readConfigSnapshot>,
  keys: string[],
  effectiveConfig: () => object,
  onApply?: (key: string, value: unknown) => void
): void {
  const current = owner.agent.getConfig();
  const previous = new Map(keys.map((key) => [key, getNestedValue(current, key)]));
  const apply = (key: string, value: unknown) => {
    if (owner.applyConfigKey) owner.applyConfigKey(key, value);
    else setConfigValue(current, key, value);
    onApply?.(key, value);
  };
  writeRawConfig(snapshot.raw, owner.configPath);
  const attempted: string[] = [];
  try {
    const effective = effectiveConfig();
    for (const key of keys) {
      attempted.push(key);
      apply(key, getNestedValue(effective, key));
    }
  } catch (error) {
    const failures = [error];
    try {
      snapshot.restore();
    } catch (restoreError) {
      failures.push(restoreError);
    }
    for (const key of attempted.reverse()) {
      try {
        apply(key, previous.get(key));
      } catch (restoreError) {
        failures.push(restoreError);
      }
    }
    if (failures.length > 1) throw new AggregateError(failures, "Configuration rollback failed");
    throw error;
  }
}
