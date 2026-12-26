import type Database from "better-sqlite3";
import type { RegisteredTool, ToolAccessLevel } from "./types.js";
import { enforceMinimumAccess } from "./scope.js";
import {
  loadAllToolConfigs,
  initializeToolConfig,
  saveToolConfig,
  type ToolConfig,
} from "../../memory/tool-config.js";

// Saved tasks and permissions can outlive the name advertised to the model.
const renamedTools = new Map([["telegram_get_resale_gifts", "telegram_search_gifts"]]);

export function canonicalToolName(name: string): string {
  return renamedTools.get(name) ?? name;
}

export class ToolConfigStore {
  private toolConfigs = new Map<string, ToolConfig>();
  private db: Database.Database | null = null;

  constructor(private readonly tools: ReadonlyMap<string, RegisteredTool>) {}

  clear(): void {
    this.toolConfigs.clear();
  }

  forget(name: string): void {
    this.toolConfigs.delete(name);
  }

  minimumAccess(name: string): ToolAccessLevel {
    return this.tools.get(name)?.minimumAccess ?? "all";
  }

  level(name: string): ToolAccessLevel {
    return enforceMinimumAccess(
      this.toolConfigs.get(name)?.level ?? "all",
      this.minimumAccess(name)
    );
  }

  /**
   * Seed DB config defaults for any of `names` lacking one, then reload the
   * in-memory config cache once if anything was seeded. No-op without a DB.
   */
  seed(names: Iterable<string>): void {
    if (!this.db) return;
    let seeded = false;
    for (const name of names) {
      if (!this.toolConfigs.has(name)) {
        initializeToolConfig(this.db, name, this.minimumAccess(name));
        seeded = true;
      }
    }
    if (seeded) {
      this.toolConfigs = loadAllToolConfigs(this.db);
    }
  }

  load(db: Database.Database): void {
    this.db = db;
    this.toolConfigs = loadAllToolConfigs(db);
    // Copy existing restrictions before seeding defaults. Keep the old row for downgrades.
    for (const [legacy, name] of renamedTools) {
      const previous = this.toolConfigs.get(legacy);
      if (previous && this.tools.has(name) && !this.toolConfigs.has(name)) {
        saveToolConfig(db, name, previous.level, previous.updatedBy ?? undefined);
        this.toolConfigs.set(name, { ...previous, toolName: name });
      }
    }
    // Seed DB with defaults for tools that don't have config yet
    this.seed(this.tools.keys());
    // Security floors are code invariants, not user-configurable defaults. Clamp
    // stale rows created before the floor existed so restarts remain coherent.
    let reconciled = false;
    for (const name of this.tools.keys()) {
      const config = this.toolConfigs.get(name);
      if (!config) continue;
      const clamped = enforceMinimumAccess(config.level, this.minimumAccess(name));
      if (clamped !== config.level) {
        saveToolConfig(db, name, clamped, config.updatedBy ?? undefined);
        reconciled = true;
      }
    }
    if (reconciled) this.toolConfigs = loadAllToolConfigs(db);
  }

  update(name: string, level: ToolAccessLevel, updatedBy?: number): boolean {
    if (!this.tools.has(name) || !this.db) return false;
    saveToolConfig(this.db, name, enforceMinimumAccess(level, this.minimumAccess(name)), updatedBy);
    this.toolConfigs = loadAllToolConfigs(this.db);
    return true;
  }
}
