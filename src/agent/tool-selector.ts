import type { Context, Tool as PiAiTool } from "@earendil-works/pi-ai";
import type { Config } from "../config/schema.js";
import { EMBEDDING_QUERY_MAX_CHARS } from "../constants/limits.js";
import type { EmbeddingProvider } from "../memory/embeddings/provider.js";
import { createLogger } from "../utils/logger.js";
import { enrichRAGQuery, isTrivialMessage } from "./runtime-utils.js";
import type { ToolRegistry } from "./tools/registry.js";

const log = createLogger("Agent");

export function enforceProviderToolLimit(tools: PiAiTool[], toolLimit: number | null): PiAiTool[] {
  if (toolLimit === null || tools.length <= toolLimit) return tools;
  const priority = new Map([
    ["tool_search", 0],
    ["tool_result_read", 1],
  ]);
  return tools
    .map((tool, index) => ({ tool, index, priority: priority.get(tool.name) ?? 2 }))
    .sort((left, right) => left.priority - right.priority || left.index - right.index)
    .slice(0, toolLimit)
    .map(({ tool }) => tool);
}

/** Compute the enriched RAG embedding concurrently with the rest of turn preparation. */
export function computeRagEmbedding(
  embedder: EmbeddingProvider | null,
  effectiveMessage: string,
  context: Context
): Promise<number[]> | undefined {
  if (!embedder || isTrivialMessage(effectiveMessage)) return undefined;

  return (async () => {
    let searchQuery = effectiveMessage;
    const recentUserMessages = context.messages
      .filter((message) => message.role === "user" && typeof message.content === "string")
      .slice(-3)
      .map((message) => {
        const text = message.content as string;
        const bodyMatch = text.match(/\] (.+)/s);
        return (bodyMatch ? bodyMatch[1] : text).trim();
      })
      .filter((text) => text.length > 0);
    if (recentUserMessages.length > 0) {
      searchQuery = `${effectiveMessage} ${recentUserMessages.reverse().join(" ")}`;
    }
    const enrichedQuery = enrichRAGQuery(searchQuery);
    if (enrichedQuery !== searchQuery) {
      log.debug(
        { originalLength: searchQuery.length, enrichedLength: enrichedQuery.length },
        "RAG query enriched"
      );
    }
    return embedder.embedQuery(enrichedQuery.slice(0, EMBEDDING_QUERY_MAX_CHARS));
  })();
}

/** Select core, RAG-ranked, or context-filtered tools for one turn. */
export async function selectTools(
  config: Config,
  registry: ToolRegistry | null,
  effectiveMessage: string,
  effectiveIsGroup: boolean,
  chatId: string,
  isAdmin: boolean,
  senderId: number | undefined,
  toolLimit: number | null,
  queryEmbedding: number[] | undefined
): Promise<PiAiTool[] | undefined> {
  if (!registry) return undefined;
  const toolIndex = registry.getToolIndex();
  const useRag =
    toolIndex?.isIndexed &&
    config.tool_rag?.enabled !== false &&
    !isTrivialMessage(effectiveMessage) &&
    !(toolLimit === null && config.tool_rag?.skip_unlimited_providers !== false);

  if (config.tool_search?.enabled) {
    const tools = enforceProviderToolLimit(
      registry.getCoreTools(effectiveIsGroup, chatId, isAdmin, senderId),
      toolLimit
    );
    // Leave a slot for on-demand discovery on providers with a small tool limit.
    const capacity = toolLimit === null ? 3 : Math.min(3, toolLimit - tools.length - 1);
    if (useRag && capacity > 0) {
      try {
        const ranked = await toolIndex.search(effectiveMessage, queryEmbedding ?? []);
        const target = tools.length + capacity;
        for (const { name } of ranked) {
          if (tools.some((tool) => tool.name === name)) continue;
          if (!registry.passesFilters(name, effectiveIsGroup, chatId, isAdmin, senderId)) continue;
          const tool = registry.getAll().find((entry) => entry.name === name);
          if (tool) tools.push(tool);
          if (tools.length >= target) break;
        }
      } catch (error) {
        log.warn({ err: error }, "Tool preselection failed, keeping on-demand discovery");
      }
    }
    log.info(`ToolSearch: ${tools.length} initial tools (${registry.count} total available)`);
    return tools;
  }
  if (useRag && queryEmbedding) {
    const tools = await registry.getForContextWithRAG(
      effectiveMessage,
      queryEmbedding,
      effectiveIsGroup,
      toolLimit,
      chatId,
      isAdmin,
      senderId
    );
    const searchTool = registry.getAll().find((tool) => tool.name === "tool_search");
    if (searchTool && !tools.some((tool) => tool.name === "tool_search")) tools.push(searchTool);
    const limitedTools = enforceProviderToolLimit(tools, toolLimit);
    log.info(`Tool RAG: ${limitedTools.length}/${registry.count} tools selected`);
    log.debug(`Tool RAG selected: ${limitedTools.map((tool) => tool.name).join(", ")}`);
    return limitedTools;
  }
  return registry.getForContext(effectiveIsGroup, toolLimit, chatId, isAdmin, senderId);
}
