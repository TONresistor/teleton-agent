import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Database from "better-sqlite3";
import { ensureSchema } from "../schema.js";
import { ContextBuilder } from "../search/context.js";
import type { EmbeddingProvider } from "../embeddings/provider.js";
import type { VectorSearchWorkerClient } from "../workers/vector-search-client.js";

describe("ContextBuilder worker retrieval", () => {
  let db: InstanceType<typeof Database>;

  beforeEach(() => {
    db = new Database(":memory:");
    ensureSchema(db);
  });

  afterEach(() => db.close());

  it("excludes the current message and deduplicates local/global results", async () => {
    db.prepare("INSERT INTO tg_chats (id, type) VALUES ('current', 'group')").run();
    const insert = db.prepare(
      `INSERT INTO tg_messages
         (id, chat_id, text, embedding_status, is_from_agent, timestamp)
       VALUES (?, 'current', ?, 'disabled', ?, ?)`
    );
    insert.run("previous", "Recent message", 0, 1);
    insert.run("current-id", "Current request", 0, 2);

    const embedder = {
      id: "test",
      model: "test",
      dimensions: 2,
      embedQuery: vi.fn().mockResolvedValue([1, 0]),
      embedBatch: vi.fn(),
    } satisfies EmbeddingProvider;
    const search = vi.fn().mockResolvedValue({
      knowledge: [
        {
          id: "knowledge",
          text: "Known fact",
          source: "memory",
          path: "workspace/MEMORY.md",
          startLine: 8,
          createdAt: 1,
          score: 1,
        },
      ],
      currentChat: [
        { id: "current\u001fprevious", text: "Recent message", source: "current", score: 1 },
        {
          id: "current\u001flocal",
          text: "Unique local",
          source: "current",
          messageId: "local",
          senderId: "42",
          createdAt: 1,
          score: 0.9,
        },
      ],
      otherChats: [
        { id: "other\u001fduplicate", text: " unique   LOCAL ", source: "other", score: 0.8 },
        {
          id: "other\u001fglobal",
          text: "Unique global",
          source: "other",
          messageId: "global",
          isFromAgent: true,
          score: 0.7,
        },
      ],
      timingsMs: { knowledge: 1, currentChat: 1, otherChats: 1, total: 3 },
    });
    const worker = { search } as unknown as VectorSearchWorkerClient;
    const builder = new ContextBuilder(db, embedder, true, worker);

    const context = await builder.buildContext({
      query: "Current request",
      queryEmbedding: [1, 0],
      chatId: "current",
      currentMessageId: "current-id",
      searchAllChats: true,
      maxRecentMessages: 10,
      maxRelevantChunks: 5,
    });

    expect(context.recentMessages).toEqual([{ role: "user", content: "Recent message" }]);
    expect(context.relevantKnowledge).toEqual([
      "[workspace/MEMORY.md:8 · indexed 1970-01-01] Known fact",
    ]);
    expect(context.relevantFeed).toEqual([
      "[Telegram · chat current · message local · user 42 · 1970-01-01T00:00:01.000Z] Unique local",
      "[Telegram · chat other · message global · agent] Unique global",
    ]);
    expect(search).toHaveBeenCalledWith(
      expect.objectContaining({ currentMessageId: "current-id" })
    );
  });

  it("omits transcript copies from the fallback while preserving later user repetitions", async () => {
    db.prepare("INSERT INTO tg_chats (id, type) VALUES ('local', 'dm')").run();
    const insert = db.prepare(
      "INSERT INTO tg_messages (id, chat_id, text, timestamp, is_from_agent) VALUES (?, 'local', ?, ?, ?)"
    );
    insert.run("1", "same request", 1, 0);
    insert.run("2", "my response", 2, 1);
    insert.run("3", "same request", 3, 0);
    const builder = new ContextBuilder(db, {} as never, false);
    const options = {
      query: "unmatched",
      queryEmbedding: [],
      chatId: "local",
      includeAgentMemory: false,
    };
    const context = await builder.buildContext({
      ...options,
      transcript: [
        {
          role: "user",
          timestamp: 1000,
          content: "[Telegram] <user_message>same request</user_message>",
        },
        {
          role: "assistant",
          timestamp: 1500,
          content: [{ type: "text", text: "my response" }],
        } as never,
      ],
    });
    expect(context.relevantFeed).toEqual([expect.stringContaining("message 3")]);
    expect((await builder.buildContext(options)).relevantFeed).toHaveLength(3);
  });

  it("keeps other chats and partial matches while removing exact prompt and transcript copies", async () => {
    const search = vi.fn().mockResolvedValue({
      knowledge: [
        { text: "Daily   report", source: "memory" },
        { text: "Evening", source: "memory" },
      ],
      currentChat: [{ id: "local-1", text: "identical", source: "local", createdAt: 1 }],
      otherChats: [{ id: "other-1", text: "identical", source: "other", createdAt: 1 }],
      timingsMs: {},
    });
    const builder = new ContextBuilder(db, {} as never, true, { search } as never);
    const result = await builder.buildContext({
      query: "report",
      queryEmbedding: [1],
      chatId: "local",
      searchAllChats: true,
      promptMemory: "## Notes\nDaily report\nEvening cancelled",
      transcript: [{ role: "user", timestamp: 1000, content: "identical" }],
    });
    expect(result.relevantKnowledge).toEqual(["[memory] Evening"]);
    expect(result.relevantFeed).toEqual([expect.stringContaining("chat other")]);
  });

  it("falls back to FTS when the vector worker fails", async () => {
    db.prepare("INSERT INTO tg_chats (id, type) VALUES ('current', 'group')").run();
    db.prepare(
      `INSERT INTO tg_messages
         (id, chat_id, text, embedding_status, is_from_agent, timestamp)
       VALUES ('history', 'current', 'historical fallback result', 'disabled', 0, 1)`
    ).run();
    const embedder = {
      id: "test",
      model: "test",
      dimensions: 2,
      embedQuery: vi.fn().mockResolvedValue([1, 0]),
      embedBatch: vi.fn(),
    } satisfies EmbeddingProvider;
    const worker = {
      search: vi.fn().mockRejectedValue(new Error("worker unavailable")),
    } as unknown as VectorSearchWorkerClient;
    const builder = new ContextBuilder(db, embedder, true, worker);

    const context = await builder.buildContext({
      query: "historical fallback",
      queryEmbedding: [1, 0],
      chatId: "current",
      maxRecentMessages: 0,
      includeAgentMemory: false,
    });

    expect(context.relevantFeed).toEqual([
      "[Telegram · chat current · message history · user · 1970-01-01T00:00:01.000Z] historical fallback result",
    ]);
  });
});
