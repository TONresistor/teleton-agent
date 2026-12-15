import type { Message } from "@earendil-works/pi-ai";
import { extractText } from "../../utils/pi-message.js";
import { sanitizeForContext } from "../../utils/sanitize.js";
import type Database from "better-sqlite3";
import type { EmbeddingProvider } from "../embeddings/provider.js";
import { HybridSearch, parseTemporalIntent, type HybridSearchResult } from "./hybrid.js";
import { MessageStore } from "../feed/messages.js";
import { createLogger } from "../../utils/logger.js";
import { FEED_MESSAGE_MAX_CHARS } from "../../constants/limits.js";
import type { VectorSearchResult } from "../workers/protocol.js";
import type { VectorSearchWorkerClient } from "../workers/vector-search-client.js";

const log = createLogger("Memory");

/** Put the highest-ranked chunks at the context edges to reduce lost-in-the-middle. */
function reorderForEdges<T>(items: T[]): T[] {
  if (items.length <= 2) return items;
  const result: T[] = new Array(items.length);
  let left = 0;
  let right = items.length - 1;
  for (let i = 0; i < items.length; i++) {
    if (i % 2 === 0) result[left++] = items[i];
    else result[right--] = items[i];
  }
  return result;
}

function truncateFeedMessage(text: string): string {
  if (text.length <= FEED_MESSAGE_MAX_CHARS) return text;
  return text.slice(0, FEED_MESSAGE_MAX_CHARS) + "... [truncated]";
}

function formatFeedMessage(
  chatId: string,
  text: string,
  message: {
    messageId?: string;
    senderId?: string | null;
    isFromAgent?: boolean;
    createdAt?: number;
  }
): string {
  const author = message.isFromAgent
    ? "agent"
    : message.senderId
      ? `user ${message.senderId}`
      : "user";
  const reference = message.messageId ? ` · message ${message.messageId}` : "";
  const date = message.createdAt ? ` · ${new Date(message.createdAt * 1000).toISOString()}` : "";
  return `[Telegram · chat ${chatId}${reference} · ${author}${date}] ${truncateFeedMessage(text)}`;
}

function normalizeResultText(text: string): string {
  return text.trim().replace(/\s+/g, " ").toLowerCase();
}

// Match whole messages only. Telegram timestamps are seconds, transcript timestamps are ms.
function transcriptKeys(messages: readonly Message[]): Set<string> {
  const keys = new Set<string>();
  for (const message of messages) {
    if (message.role === "assistant") {
      const text = extractText(message).trim();
      if (text) keys.add(`agent:${text}`);
    } else if (message.role === "user") {
      const text = extractText(message);
      const start = text.lastIndexOf("<user_message>");
      const content =
        start >= 0 && text.endsWith("</user_message>")
          ? text.slice(start + "<user_message>".length, -"</user_message>".length)
          : text;
      keys.add(`${Math.floor(message.timestamp / 1000)}:${content.trim()}`);
    }
  }
  return keys;
}

export interface ContextOptions {
  transcript?: readonly Message[];
  promptMemory?: string | null;
  query: string;
  chatId: string;
  includeAgentMemory?: boolean;
  includeFeedHistory?: boolean;
  searchAllChats?: boolean;
  maxRecentMessages?: number;
  maxRelevantChunks?: number;
  maxTokens?: number;
  queryEmbedding?: number[];
  currentMessageId?: string;
}

export interface Context {
  recentMessages: Array<{ role: string; content: string }>;
  relevantKnowledge: string[];
  relevantFeed: string[];
  estimatedTokens: number;
}

export class ContextBuilder {
  private hybridSearch: HybridSearch;
  private messageStore: MessageStore;

  constructor(
    private db: Database.Database,
    private embedder: EmbeddingProvider,
    vectorEnabled: boolean,
    private vectorSearchWorker?: VectorSearchWorkerClient
  ) {
    this.hybridSearch = new HybridSearch(db, vectorEnabled);
    this.messageStore = new MessageStore(db, embedder, vectorEnabled);
  }

  async buildContext(options: ContextOptions): Promise<Context> {
    const {
      query,
      chatId,
      includeAgentMemory = true,
      includeFeedHistory = true,
      searchAllChats = false,
      maxRecentMessages = 20,
      maxRelevantChunks = 5,
      currentMessageId,
    } = options;

    const queryEmbedding = options.queryEmbedding ?? (await this.embedder.embedQuery(query));
    const recentTgMessages = this.messageStore
      .getRecentMessages(chatId, maxRecentMessages + (currentMessageId ? 1 : 0))
      .filter((message) => message.id !== currentMessageId)
      .slice(-maxRecentMessages);
    const recentMessages = recentTgMessages.map((message) => ({
      role: message.isFromAgent ? "assistant" : "user",
      content: message.text ?? "",
    }));
    const recentTexts = new Set(
      recentTgMessages
        .map((message) => message.text && normalizeResultText(message.text))
        .filter((text): text is string => Boolean(text))
    );

    const { afterTimestamp } = parseTemporalIntent(query);
    const searchResults = await this.searchContext({
      query,
      queryEmbedding,
      chatId,
      currentMessageId,
      afterTimestamp,
      includeAgentMemory,
      includeFeedHistory,
      searchAllChats,
      maxRelevantChunks,
    });

    // Compare complete lines so a short fact cannot match part of a different statement.
    const memory = `\n${options.promptMemory ?? ""}\n`.replace(/[ \t]+/g, " ");
    const relevantKnowledge = reorderForEdges(
      searchResults.knowledge
        .filter(
          ({ text }) => !memory.includes(`\n${sanitizeForContext(text).replace(/[ \t]+/g, " ")}\n`)
        )
        .map((result) => {
          const source = result.path ?? result.source;
          const line = result.startLine ? `:${result.startLine}` : "";
          const date = result.createdAt
            ? ` · indexed ${new Date(result.createdAt * 1000).toISOString().slice(0, 10)}`
            : "";
          return `[${source}${line}${date}] ${result.text}`;
        })
    );
    const relevantFeed: string[] = [];
    if (includeFeedHistory) {
      const transcript = transcriptKeys(options.transcript ?? []);
      const inTranscript = (text: string, fromAgent?: boolean, timestamp?: number) =>
        transcript.has(
          fromAgent ? `agent:${text.trim()}` : `${timestamp}:${sanitizeForContext(text)}`
        );
      const seenIds = new Set<string>();
      const seenTexts = new Set(recentTexts);
      for (const result of [...searchResults.currentChat, ...searchResults.otherChats]) {
        const normalized = normalizeResultText(result.text);
        if (!normalized || seenIds.has(result.id) || seenTexts.has(normalized)) continue;
        if (
          result.source === chatId &&
          inTranscript(result.text, result.isFromAgent, result.createdAt)
        )
          continue;
        seenIds.add(result.id);
        seenTexts.add(normalized);
        relevantFeed.push(formatFeedMessage(result.source, result.text, result));
      }

      if (relevantFeed.length === 0 && recentTgMessages.length > 0) {
        relevantFeed.push(
          ...recentTgMessages
            .slice(-maxRelevantChunks)
            .filter(
              (message) =>
                message.text && !inTranscript(message.text, message.isFromAgent, message.timestamp)
            )
            .map((message) =>
              formatFeedMessage(chatId, message.text ?? "", {
                messageId: message.id,
                senderId: message.senderId,
                isFromAgent: message.isFromAgent,
                createdAt: message.timestamp,
              })
            )
        );
      }
    }

    const allText =
      recentMessages.map((message) => message.content).join(" ") +
      relevantKnowledge.join(" ") +
      relevantFeed.join(" ");
    return {
      recentMessages,
      relevantKnowledge,
      relevantFeed,
      estimatedTokens: Math.ceil(allText.length / 4),
    };
  }

  private async searchContext(options: {
    query: string;
    queryEmbedding: number[];
    chatId: string;
    currentMessageId?: string;
    afterTimestamp?: number;
    includeAgentMemory: boolean;
    includeFeedHistory: boolean;
    searchAllChats: boolean;
    maxRelevantChunks: number;
  }): Promise<Pick<VectorSearchResult, "knowledge" | "currentChat" | "otherChats">> {
    if (this.vectorSearchWorker && options.queryEmbedding.length > 0) {
      try {
        const result = await this.vectorSearchWorker.search({
          type: "search",
          query: options.query,
          queryEmbedding: options.queryEmbedding,
          chatId: options.chatId,
          currentMessageId: options.currentMessageId,
          afterTimestamp: options.afterTimestamp,
          includeKnowledge: options.includeAgentMemory,
          includeFeedHistory: options.includeFeedHistory,
          knowledgeLimit: options.maxRelevantChunks,
          messageLimit: options.maxRelevantChunks,
          searchAllChats: options.searchAllChats,
        });
        log.debug({ timingsMs: result.timingsMs }, "RAG vector worker search complete");
        this.trackKnowledgeAccess(result.knowledge);
        return result;
      } catch (error) {
        log.warn({ err: error }, "Vector search worker failed; falling back to FTS");
      }
    }

    const search = this.vectorSearchWorker ? new HybridSearch(this.db, false) : this.hybridSearch;
    const knowledge = options.includeAgentMemory
      ? await search.searchKnowledge(options.query, options.queryEmbedding, {
          limit: options.maxRelevantChunks,
        })
      : [];
    const currentChat = options.includeFeedHistory
      ? await search.searchMessages(options.query, options.queryEmbedding, {
          chatId: options.chatId,
          excludeMessageId: options.currentMessageId,
          limit: options.maxRelevantChunks,
          afterTimestamp: options.afterTimestamp,
        })
      : [];
    const otherChats =
      options.includeFeedHistory && options.searchAllChats
        ? await search.searchMessages(options.query, options.queryEmbedding, {
            excludeChatId: options.chatId,
            limit: options.maxRelevantChunks,
            afterTimestamp: options.afterTimestamp,
          })
        : [];
    return { knowledge, currentChat, otherChats };
  }

  private trackKnowledgeAccess(results: HybridSearchResult[]): void {
    if (results.length === 0) return;
    const ids = results.map((result) => result.id);
    setImmediate(() => {
      try {
        const placeholders = ids.map(() => "?").join(", ");
        this.db
          .prepare(
            `UPDATE knowledge SET access_count = access_count + 1, last_accessed_at = unixepoch()
             WHERE id IN (${placeholders})`
          )
          .run(...ids);
      } catch {
        // Best-effort metadata; search results remain valid.
      }
    });
  }
}
