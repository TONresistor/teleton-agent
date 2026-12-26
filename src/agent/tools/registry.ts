import { checkToolAccess, denialMessage, type AccessContext } from "./tool-access.js";
import { executeRegistered } from "./tool-execution.js";
import { isTelegramWalletEnabled } from "../../ton/wallet-service.js";
import { validateToolCall } from "@earendil-works/pi-ai";
import type { Tool as PiAiTool, ToolCall } from "@earendil-works/pi-ai";
import type { TSchema } from "@sinclair/typebox";
import type {
  RegisteredTool,
  RuntimeMode,
  Tool,
  ToolContext,
  ToolExecutor,
  ToolAccessLevel,
  ToolMode,
  ToolResult,
  ToolScope,
} from "./types.js";
import type { EmbeddingProvider } from "../../memory/embeddings/provider.js";
import type { ModulePermissions } from "./module-permissions.js";
import type Database from "better-sqlite3";
import { canonicalToolName, ToolConfigStore } from "./tool-config-store.js";
import { enforceMinimumAccess, scopeToLevel, levelToScope } from "./scope.js";
import type { ToolIndex } from "./tool-index.js";
import { getErrorMessage } from "../../utils/errors.js";
import { createLogger } from "../../utils/logger.js";
import {
  buildToolNamespaceCatalog,
  formatNamespaceCatalogForPrompt,
  resolveToolNamespace,
  type ToolNamespaceCatalogEntry,
} from "./tool-namespaces.js";

const log = createLogger("Registry");

/**
 * External plugins and MCP servers are not part of the reviewed built-in policy.
 * Their actions therefore require an explicitly trusted Telegram identity even
 * when the plugin omits a scope or declares the legacy "always" scope. Authors
 * can keep genuinely read-only tools public by marking them data-bearing.
 */
function getExternalMinimumAccess(
  tool: Tool,
  scope?: ToolScope,
  declaredMinimum?: ToolAccessLevel
): ToolAccessLevel {
  const declared = declaredMinimum ?? scopeToLevel(scope);
  return tool.category === "data-bearing" ? declared : enforceMinimumAccess(declared, "allowlist");
}

export class ToolRegistry {
  // Single source of tool state — tool/executor + declared scope/mode/module/tags.
  private tools: Map<string, RegisteredTool> = new Map();
  private permissions: ModulePermissions | null = null;
  private toolArrayCache: PiAiTool[] | null = null;
  private readonly configs = new ToolConfigStore(this.tools);
  private pluginToolNames: Map<string, string[]> = new Map();
  private toolIndex: ToolIndex | null = null;
  private embedderRef: EmbeddingProvider | null = null;
  private onToolsChangedCallbacks: Array<
    (removed: string[], added: PiAiTool[]) => void | Promise<void>
  > = [];
  private mode: RuntimeMode;
  private allowFrom: Set<number> = new Set();
  private adminIds: Set<number> = new Set();
  private adminIdsConfigured = false;

  constructor(mode: RuntimeMode = "user") {
    this.mode = mode;
  }

  /**
   * Centralised insertion into the parallel registry Maps — single source for the
   * tool/scope/mode/tags/module bookkeeping shared by register() and the plugin
   * (re)registration paths. Callers own collision policy and cache invalidation.
   */
  private insertTool(
    name: string,
    entry: {
      tool: Tool;
      executor: ToolExecutor;
      scope?: ToolScope;
      minimumAccess?: ToolAccessLevel;
      allowFrom?: readonly number[];
      mode: ToolMode;
      module: string;
      tags?: string[];
    }
  ): void {
    const namespace = resolveToolNamespace(name, entry.module, entry.tool.description);
    this.tools.set(name, {
      tool: entry.tool,
      executor: entry.executor,
      scope:
        entry.scope && entry.scope !== "always" && entry.scope !== "open" ? entry.scope : undefined,
      minimumAccess: entry.minimumAccess ?? scopeToLevel(entry.scope),
      allowFrom: entry.allowFrom ? new Set(entry.allowFrom) : undefined,
      mode: entry.mode,
      module: entry.module,
      namespace,
      tags: entry.tags && entry.tags.length > 0 ? entry.tags : undefined,
    });
  }

  register<TParams = unknown>(
    tool: Tool,
    executor: ToolExecutor<TParams>,
    scope?: ToolScope,
    mode: ToolMode = "both",
    tags?: string[],
    minimumAccess?: ToolAccessLevel,
    _requiresApproval = false,
    allowFrom?: readonly number[]
  ): void {
    if (this.has(tool.name)) {
      throw new Error(`Tool "${tool.name}" is already registered`);
    }
    this.insertTool(tool.name, {
      tool,
      executor: executor as ToolExecutor,
      scope,
      mode,
      module: tool.name.split("_")[0],
      tags,
      minimumAccess,
      allowFrom,
    });
    this.toolArrayCache = null;
  }

  setPermissions(mp: ModulePermissions): void {
    this.permissions = mp;
  }

  setMode(mode: RuntimeMode): void {
    this.mode = mode;
    this.toolArrayCache = null;
    const count = Array.from(this.tools.values()).filter((rt) => {
      const toolMode = this.tools.get(rt.tool.name)?.mode;
      return !toolMode || toolMode === "both" || toolMode === mode;
    }).length;
    log.info(`Mode switched to ${mode}, ${count} tools available`);
  }

  /** Reset the registry in place so long-lived API consumers keep a valid reference. */
  reset(mode: RuntimeMode): void {
    const removed = [...this.tools.keys()];
    this.tools.clear();
    this.pluginToolNames.clear();
    this.configs.clear();
    this.toolArrayCache = null;
    this.toolIndex = null;
    this.embedderRef = null;
    this.permissions = null;
    this.mode = mode;
    this.allowFrom.clear();
    this.adminIds.clear();
    this.adminIdsConfigured = false;
    this.onToolsChangedCallbacks.length = 0;
    if (removed.length > 0) log.debug(`Reset tool registry (${removed.length} tools removed)`);
  }

  setAllowFrom(ids: number[]): void {
    this.allowFrom = new Set(ids);
  }

  setAdminIds(ids: number[]): void {
    this.adminIds = new Set(ids);
    this.adminIdsConfigured = true;
  }

  getAvailableModules(): string[] {
    const modules = new Set(Array.from(this.tools.values()).map((rt) => rt.module));
    return Array.from(modules).sort();
  }

  getModuleToolCount(module: string): number {
    let count = 0;
    for (const rt of this.tools.values()) {
      if (rt.module === module) count++;
    }
    return count;
  }

  getModuleTools(module: string): Array<{ name: string; scope: ToolScope }> {
    const result: Array<{ name: string; scope: ToolScope }> = [];
    for (const [name, rt] of this.tools) {
      if (rt.module === module) {
        result.push({ name, scope: this.getEffectiveScope(name) });
      }
    }
    return result.sort((a, b) => a.name.localeCompare(b.name));
  }

  getAll(): PiAiTool[] {
    if (!this.toolArrayCache) {
      this.toolArrayCache = Array.from(this.tools.values()).map((rt) => rt.tool);
    }
    return this.toolArrayCache;
  }

  private checkAccess(name: string, ctx: AccessContext) {
    return checkToolAccess(name, ctx, {
      tool: this.tools.get(name),
      mode: this.mode,
      level: this.getEffectiveLevel(name),
      allowFrom: this.allowFrom,
      permissions: this.permissions,
    });
  }

  async execute(toolCall: ToolCall, context: ToolContext): Promise<ToolResult> {
    const name = canonicalToolName(toolCall.name);
    if (name !== toolCall.name) toolCall = { ...toolCall, name };
    const registered = this.tools.get(name);

    if (!registered) {
      return {
        success: false,
        error: `Unknown tool: ${toolCall.name}`,
      };
    }

    // Defense-in-depth authorization (tools are also filtered from the LLM tool list)
    const isAdmin = this.adminIdsConfigured
      ? this.adminIds.has(context.senderId)
      : (context.config?.telegram.admin_ids.includes(context.senderId) ?? false);
    const access = this.checkAccess(toolCall.name, {
      isGroup: context.isGroup,
      isAdmin,
      isGuest: context.isGuest,
      senderId: context.senderId,
      chatId: context.chatId,
    });
    if (!access.ok) {
      return { success: false, error: denialMessage(toolCall.name, access.reason, this.mode) };
    }

    try {
      const validatedArgs = validateToolCall(this.getAll(), toolCall);

      const executorContext =
        toolCall.name === "telegram_create_scheduled_task"
          ? { ...context, getToolCategory: (name: string) => this.getToolCategory(name) }
          : context;
      return await executeRegistered(toolCall.name, registered, validatedArgs, executorContext);
    } catch (error) {
      log.error({ err: error }, `Error executing tool ${toolCall.name}`);
      return {
        success: false,
        error: getErrorMessage(error),
      };
    }
  }

  getForContext(
    isGroup: boolean,
    toolLimit: number | null,
    chatId?: string,
    isAdmin?: boolean,
    senderId?: number
  ): PiAiTool[] {
    const filtered = Array.from(this.tools.values())
      .filter((rt) => this.passesFilters(rt.tool.name, isGroup, chatId, isAdmin, senderId))
      .map((rt) => rt.tool);

    if (toolLimit !== null && filtered.length > toolLimit) {
      log.warn(
        `Provider tool limit: ${toolLimit}, after scope filter: ${filtered.length}. Truncating to ${toolLimit} tools.`
      );
      return filtered.slice(0, toolLimit);
    }
    return filtered;
  }

  isPluginModule(moduleName: string): boolean {
    return this.pluginToolNames.has(moduleName);
  }

  has(name: string): boolean {
    return this.tools.has(canonicalToolName(name));
  }

  get count(): number {
    return this.tools.size;
  }

  getToolCategory(name: string): "data-bearing" | "action" | undefined {
    const registered = this.tools.get(canonicalToolName(name));
    return registered?.tool.category;
  }

  loadConfigFromDB(db: Database.Database): void {
    this.configs.load(db);
    this.toolArrayCache = null;
  }

  private getEffectiveLevel(toolName: string): ToolAccessLevel {
    if (
      (toolName.startsWith("telegram_wallet_") ||
        toolName === "telegram_get_wallet_address" ||
        toolName === "telegram_buy_onchain_gift" ||
        toolName.startsWith("telegram_manage_onchain_gift_")) &&
      !isTelegramWalletEnabled()
    )
      return "off";
    return this.configs.level(toolName);
  }

  /**
   * Legacy single-value scope view (derived from the level). Kept for backward-
   * compatible callers (getModuleTools).
   */
  private getEffectiveScope(toolName: string): ToolScope {
    return levelToScope(this.getEffectiveLevel(toolName));
  }

  /**
   * Check if a tool is enabled (i.e. not off).
   */
  isToolEnabled(toolName: string): boolean {
    return this.getEffectiveLevel(canonicalToolName(toolName)) !== "off";
  }

  /**
   * Update a tool's access level (primary writer).
   */
  updateToolLevel(toolName: string, level: ToolAccessLevel, updatedBy?: number): boolean {
    if (!this.configs.update(canonicalToolName(toolName), level, updatedBy)) return false;
    this.toolArrayCache = null;

    return true;
  }

  /**
   * Toggle a tool on/off (backward-compatible adapter). Disabling sets the level
   * off; re-enabling an off tool restores its code-declared default.
   */
  setToolEnabled(toolName: string, enabled: boolean, updatedBy?: number): boolean {
    toolName = canonicalToolName(toolName);
    if (!this.tools.has(toolName)) return false;

    let next: ToolAccessLevel;
    if (!enabled) {
      next = "off";
    } else if (this.getEffectiveLevel(toolName) === "off") {
      next = this.configs.minimumAccess(toolName);
    } else {
      next = this.getEffectiveLevel(toolName);
    }
    return this.updateToolLevel(toolName, next, updatedBy);
  }

  /**
   * Apply a legacy single-value scope (backward-compatible adapter).
   */
  updateToolScope(toolName: string, scope: ToolScope, updatedBy?: number): boolean {
    return this.updateToolLevel(toolName, scopeToLevel(scope), updatedBy);
  }

  /**
   * Get a tool's effective access level (DB override or code default).
   */
  getToolConfig(toolName: string): { level: ToolAccessLevel } | null {
    toolName = canonicalToolName(toolName);
    if (!this.tools.has(toolName)) return null;
    return { level: this.getEffectiveLevel(toolName) };
  }

  /**
   * Register all tools belonging to a plugin (tracks ownership for hot-reload).
   */
  registerPluginTools(
    pluginName: string,
    tools: Array<{
      tool: Tool;
      executor: ToolExecutor;
      scope?: ToolScope;
      mode?: ToolMode;
      minimumAccess?: ToolAccessLevel;
      requiresApproval?: boolean;
    }>
  ): number {
    if (this.pluginToolNames.has(pluginName)) {
      this.replacePluginTools(pluginName, tools);
      return this.pluginToolNames.get(pluginName)?.length ?? 0;
    }

    const names: string[] = [];
    for (const { tool, executor, scope, mode, minimumAccess } of tools) {
      if (this.has(tool.name)) continue;
      this.insertTool(tool.name, {
        tool,
        executor,
        scope,
        mode: mode ?? "both",
        module: pluginName,
        minimumAccess: getExternalMinimumAccess(tool, scope, minimumAccess),
      });
      names.push(tool.name);
    }
    this.pluginToolNames.set(pluginName, names);

    // Seed new tools into DB config (if DB is initialized)
    this.configs.seed(names);

    this.toolArrayCache = null;

    // Notify Tool RAG about new tools
    if (names.length > 0) {
      const addedTools = names.map((n) => this.tools.get(n)?.tool).filter((t): t is Tool => !!t);
      this.notifyToolsChanged([], addedTools);
    }

    return names.length;
  }

  /**
   * Replace all tools belonging to a plugin with new ones (hot-reload).
   * Atomically removes old tools then registers new ones.
   */
  replacePluginTools(
    pluginName: string,
    newTools: Array<{
      tool: Tool;
      executor: ToolExecutor;
      scope?: ToolScope;
      mode?: ToolMode;
      minimumAccess?: ToolAccessLevel;
      requiresApproval?: boolean;
    }>
  ): void {
    // Collect old tool names before removal (allowed to re-register these)
    const previousNames = new Set(this.pluginToolNames.get(pluginName) ?? []);
    this.removePluginTools(pluginName, false);
    const names: string[] = [];
    for (const { tool, executor, scope, mode, minimumAccess } of newTools) {
      // Prevent overwriting core/other-plugin tools
      if (this.has(tool.name) && !previousNames.has(tool.name)) {
        log.warn(
          `Plugin "${pluginName}" tried to overwrite existing tool "${tool.name}" — skipped`
        );
        continue;
      }
      this.insertTool(tool.name, {
        tool,
        executor,
        scope,
        mode: mode ?? "both",
        module: pluginName,
        minimumAccess: getExternalMinimumAccess(tool, scope, minimumAccess),
      });
      names.push(tool.name);
    }
    this.pluginToolNames.set(pluginName, names);

    // Seed new tools into DB config (if DB is initialized)
    this.configs.seed(names);

    this.toolArrayCache = null;

    // Notify Tool RAG about replaced tools
    const removedNames = [...previousNames].filter((n) => !names.includes(n));
    const addedTools = names.map((n) => this.tools.get(n)?.tool).filter((t): t is Tool => !!t);
    if (removedNames.length > 0 || addedTools.length > 0) {
      this.notifyToolsChanged(removedNames, addedTools);
    }
  }

  /**
   * Remove all tools belonging to a plugin.
   */
  removePluginTools(pluginName: string, notify = true): void {
    const tracked = this.pluginToolNames.get(pluginName);
    if (tracked) {
      for (const name of tracked) {
        this.tools.delete(name);
        // Also drop the runtime config so removed plugin tools don't leak (prev. omitted)
        this.configs.forget(name);
      }
      this.pluginToolNames.delete(pluginName);
      if (notify && tracked.length > 0) this.notifyToolsChanged(tracked, []);
    }
    this.toolArrayCache = null;
  }

  // ─── Tool RAG ──────────────────────────────────────────────────

  setToolIndex(index: ToolIndex | null): void {
    this.toolIndex = index;
  }

  getToolIndex(): ToolIndex | null {
    return this.toolIndex;
  }

  setEmbedder(embedder: EmbeddingProvider | null): void {
    this.embedderRef = embedder;
  }

  getEmbedder(): EmbeddingProvider | null {
    return this.embedderRef;
  }

  // ─── ToolSearch helpers ────────────────────────────────────────

  /**
   * Return the TypeBox parameter schema for a tool, or null if not found.
   * Used by tool_search executor to provide full schemas to the LLM.
   */
  getToolSchema(name: string): TSchema | null {
    const registered = this.tools.get(canonicalToolName(name));
    return registered?.tool.parameters ?? null;
  }

  /**
   * Returns true if a tool passes all scope/mode/enabled filters for the given context.
   * Extracted from getForContext() for reuse by tool_search and getCoreTools().
   */
  passesFilters(
    name: string,
    isGroup: boolean,
    chatId?: string,
    isAdmin?: boolean,
    senderId?: number
  ): boolean {
    name = canonicalToolName(name);
    if (!this.tools.has(name)) return false;
    return this.checkAccess(name, { isGroup, isAdmin: isAdmin ?? false, senderId, chatId }).ok;
  }

  /**
   * Return PiAiTool[] for all tools tagged "core" that pass scope/mode filters.
   * Used by the runtime when tool_search.enabled is true to build the initial tool set.
   */
  getCoreTools(
    isGroup: boolean,
    chatId?: string,
    isAdmin?: boolean,
    senderId?: number
  ): PiAiTool[] {
    const tools = Array.from(this.tools.entries())
      .filter(([name]) => {
        const tags = this.tools.get(name)?.tags;
        if (!tags?.includes("core")) return false;
        return this.passesFilters(name, isGroup, chatId, isAdmin, senderId);
      })
      .map(([, rt]) => rt.tool);

    const catalog = this.getNamespaceCatalog(isGroup, chatId, isAdmin, senderId);
    const renderedCatalog = formatNamespaceCatalogForPrompt(catalog);
    if (!renderedCatalog) return tools;

    return tools.map((tool) =>
      tool.name === "tool_search"
        ? {
            ...tool,
            description:
              `${tool.description}\n\nAvailable tool namespaces:\n${renderedCatalog}\n` +
              "Search a namespace by name when you know the domain, or describe the capability you need.",
          }
        : tool
    );
  }

  /**
   * Build the live namespace catalog after applying the same access checks used
   * for tool exposure and execution. The catalog is derived on demand so plugin
   * hot reloads and DB-backed permission changes cannot leave stale routes.
   */
  getNamespaceCatalog(
    isGroup: boolean,
    chatId?: string,
    isAdmin?: boolean,
    senderId?: number
  ): ToolNamespaceCatalogEntry[] {
    const available = Array.from(this.tools.entries())
      .filter(([name]) => this.passesFilters(name, isGroup, chatId, isAdmin, senderId))
      .map(([, registered]) => registered);
    return buildToolNamespaceCatalog(available);
  }

  onToolsChanged(
    callback: (removed: string[], added: PiAiTool[]) => void | Promise<void>
  ): () => void {
    this.onToolsChangedCallbacks.push(callback);
    return () => {
      const index = this.onToolsChangedCallbacks.indexOf(callback);
      if (index >= 0) this.onToolsChangedCallbacks.splice(index, 1);
    };
  }

  private notifyToolsChanged(removed: string[], added: PiAiTool[]): void {
    for (const cb of this.onToolsChangedCallbacks) {
      try {
        const result = cb(removed, added);
        if (result) {
          void result.catch((error: unknown) => {
            log.error({ err: error }, "onToolsChanged callback error");
          });
        }
      } catch (error) {
        log.error({ err: error }, "onToolsChanged callback error");
      }
    }
  }

  /**
   * Select tools using semantic RAG search on the user message.
   * Falls back to getForContext() if search returns nothing.
   */
  async getForContextWithRAG(
    query: string,
    queryEmbedding: number[],
    isGroup: boolean,
    toolLimit: number | null,
    chatId?: string,
    isAdmin?: boolean,
    senderId?: number
  ): Promise<PiAiTool[]> {
    // Get scope-filtered tools (no limit applied yet)
    const scopeFiltered = this.getForContext(isGroup, null, chatId, isAdmin, senderId);
    const scopeSet = new Set(scopeFiltered.map((t) => t.name));

    if (!this.toolIndex?.isIndexed) {
      return this.applyLimit(scopeFiltered, toolLimit);
    }

    // Collect always-on tools
    const selected = new Map<string, PiAiTool>();
    for (const tool of scopeFiltered) {
      if (this.toolIndex.isAlwaysIncluded(tool.name)) {
        selected.set(tool.name, tool);
      }
    }

    // Semantic search
    try {
      const results = await this.toolIndex.search(query, queryEmbedding);

      // Add results that pass the scope filter
      for (const result of results) {
        if (scopeSet.has(result.name) && !selected.has(result.name)) {
          const tool = scopeFiltered.find((t) => t.name === result.name);
          if (tool) selected.set(result.name, tool);
        }
      }
    } catch (error) {
      log.warn({ err: error }, "Search failed, falling back to full tool set");
      return this.applyLimit(scopeFiltered, toolLimit);
    }

    // Fallback: if no results from search, send all scope-filtered
    if (selected.size === 0) {
      log.warn("No tools matched query, sending all scope-filtered tools");
      return this.applyLimit(scopeFiltered, toolLimit);
    }

    const result = Array.from(selected.values());
    return this.applyLimit(result, toolLimit);
  }

  private applyLimit(tools: PiAiTool[], toolLimit: number | null): PiAiTool[] {
    if (toolLimit !== null && tools.length > toolLimit) {
      log.warn(
        `Provider tool limit: ${toolLimit}, selected: ${tools.length}. Truncating to ${toolLimit} tools.`
      );
      return tools.slice(0, toolLimit);
    }
    return tools;
  }
}
