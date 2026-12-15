import type Database from "better-sqlite3";
import { readFileSync, existsSync, readdirSync, lstatSync } from "fs";
import { join, relative, sep } from "path";
import { KNOWLEDGE_CHUNK_SIZE } from "../../constants/limits.js";
import type { EmbeddingProvider } from "../embeddings/provider.js";
import { assertValidEmbedding, hashText, serializeEmbedding } from "../embeddings/index.js";
import { HybridSearch, type HybridSearchResult } from "../search/hybrid.js";
import type { VectorSearchWorkerClient } from "../workers/vector-search-client.js";
import { createLogger } from "../../utils/logger.js";

const log = createLogger("Memory");

export interface KnowledgeChunk {
  id: string;
  source: "memory" | "session" | "learned";
  path: string | null;
  text: string;
  startLine?: number;
  endLine?: number;
  hash: string;
}

let _instance: KnowledgeIndexer | null = null;

export function setKnowledgeIndexer(indexer: KnowledgeIndexer): void {
  _instance = indexer;
}

export function getKnowledgeIndexer(): KnowledgeIndexer | null {
  return _instance;
}

export class KnowledgeIndexer {
  private embeddingAvailable = true;
  constructor(
    private db: Database.Database,
    private workspaceDir: string,
    private embedder: EmbeddingProvider,
    private vectorEnabled: boolean,
    private vectorSearchWorker?: VectorSearchWorkerClient
  ) {}

  setEmbeddingAvailability(available: boolean): void {
    this.embeddingAvailable = available;
  }

  getEmbedder(): EmbeddingProvider {
    return this.embedder;
  }

  async search(
    query: string,
    queryEmbedding: number[],
    limit: number
  ): Promise<HybridSearchResult[]> {
    if (this.embeddingAvailable && this.vectorSearchWorker && queryEmbedding.length > 0) {
      try {
        const results = await this.vectorSearchWorker.searchKnowledge({
          type: "searchKnowledge",
          query,
          queryEmbedding,
          limit,
        });
        this.trackAccess(results);
        return results;
      } catch (error) {
        log.warn({ err: error }, "Knowledge vector worker failed; falling back to FTS");
      }
    }

    const search = new HybridSearch(
      this.db,
      this.embeddingAvailable && !this.vectorSearchWorker && this.vectorEnabled
    );
    return search.searchKnowledge(query, queryEmbedding, { limit });
  }

  async reembedPending(): Promise<number> {
    if (!this.vectorEnabled || !this.embeddingAvailable || this.embedder.dimensions === 0) return 0;
    let cursor = "";
    let indexed = 0;
    while (true) {
      const rows = this.db
        .prepare(
          `SELECT id, text FROM knowledge
        WHERE id > ? AND (embedding IS NULL OR NOT EXISTS (
          SELECT 1 FROM knowledge_vec kv WHERE kv.id = knowledge.id
        )) ORDER BY id LIMIT 16`
        )
        .all(cursor) as Array<{ id: string; text: string }>;
      if (!rows.length) return indexed;
      const embeddings = await this.embedder.embedBatch(rows.map((row) => row.text));
      if (!embeddings.length) return indexed;
      for (const embedding of embeddings) assertValidEmbedding(embedding, this.embedder.dimensions);
      if (embeddings.length !== rows.length)
        throw new Error("Knowledge embedding batch has an unexpected size");
      this.db.transaction(() => {
        for (let i = 0; i < rows.length; i++) {
          const blob = serializeEmbedding(embeddings[i]);
          this.db.prepare("DELETE FROM knowledge_vec WHERE id = ?").run(rows[i].id);
          this.db.prepare("UPDATE knowledge SET embedding = ? WHERE id = ?").run(blob, rows[i].id);
          this.db
            .prepare("INSERT INTO knowledge_vec (id, embedding) VALUES (?, ?)")
            .run(rows[i].id, blob);
        }
      })();
      indexed += rows.length;
      cursor = rows[rows.length - 1].id;
    }
  }

  async indexAll(options?: { force?: boolean }): Promise<{ indexed: number; skipped: number }> {
    const files = this.listMemoryFiles();
    let indexed = 0;
    let skipped = 0;

    for (const file of files) {
      const wasIndexed = await this.indexFile(file, options?.force);
      if (wasIndexed) {
        indexed++;
      } else {
        skipped++;
      }
    }

    return { indexed, skipped };
  }

  async indexFile(absPath: string, force?: boolean): Promise<boolean> {
    if (!existsSync(absPath) || !absPath.endsWith(".md")) {
      return false;
    }

    const content = readFileSync(absPath, "utf-8");
    const relPath = relative(this.workspaceDir, absPath).split(sep).join("/");
    const fileHash = hashText(content);
    const chunks = this.chunkMarkdown(content, relPath);

    if (!force) {
      const existing = this.db
        .prepare(
          `SELECT COUNT(*) AS count FROM knowledge WHERE path = ? AND source = 'memory'
          AND hash = ? AND (status = 'active' OR status IS NULL)`
        )
        .get(relPath, fileHash) as { count: number };

      const missingVectors =
        this.vectorEnabled &&
        this.embeddingAvailable &&
        this.db
          .prepare(
            `SELECT 1 FROM knowledge
        WHERE path = ? AND source = 'memory' AND (embedding IS NULL OR length(embedding) != ?) LIMIT 1`
          )
          .get(relPath, this.embedder.dimensions * Float32Array.BYTES_PER_ELEMENT);
      if (chunks.length && existing.count === chunks.length && !missingVectors) {
        return false;
      }
    }

    const texts = chunks.map((c) => c.text);
    const embeddings = this.embeddingAvailable ? await this.embedder.embedBatch(texts) : [];

    // Keep each source independently recoverable. Retrieval collapses identical text.
    this.db.transaction(() => {
      if (this.vectorEnabled) {
        this.db
          .prepare(
            `DELETE FROM knowledge_vec WHERE id IN (
              SELECT id FROM knowledge WHERE path = ? AND source = 'memory'
            )`
          )
          .run(relPath);
      }
      this.db.prepare(`DELETE FROM knowledge WHERE path = ? AND source = 'memory'`).run(relPath);

      const insert = this.db.prepare(`
        INSERT INTO knowledge (id, source, path, text, embedding, start_line, end_line, hash, status, memory_type)
        VALUES (?, 'memory', ?, ?, ?, ?, ?, ?, 'active', ?)
      `);

      const insertVec =
        this.vectorEnabled && this.embeddingAvailable
          ? this.db.prepare(`INSERT INTO knowledge_vec (id, embedding) VALUES (?, ?)`)
          : null;

      const memoryType = this.getMemoryType(relPath);

      for (const [index, chunk] of chunks.entries()) {
        const embedding = embeddings[index] ?? [];
        insert.run(
          chunk.id,
          chunk.path,
          chunk.text,
          embedding.length > 0 ? serializeEmbedding(embedding) : null,
          chunk.startLine,
          chunk.endLine,
          fileHash,
          memoryType
        );

        if (insertVec && embedding.length > 0) {
          insertVec.run(chunk.id, serializeEmbedding(embedding));
        }
      }
    })();

    return true;
  }

  async pruneOrphans(): Promise<{ markedInactive: number; deleted: number }> {
    // Find all active memory chunks pointing to files that no longer exist
    const paths = this.db
      .prepare(
        `SELECT DISTINCT path FROM knowledge WHERE path IS NOT NULL AND source = 'memory'
         AND (status = 'active' OR status IS NULL)`
      )
      .all() as Array<{ path: string }>;

    let markedInactive = 0;

    const orphanedPaths: string[] = [];
    for (const { path } of paths) {
      const absPath = join(this.workspaceDir, path);
      // Also check archived/ — consolidated files are moved there, keep their chunks searchable
      const archivedPath = join(
        this.workspaceDir,
        "memory",
        "archived",
        path.replace(/^memory\//, "")
      );
      if (!existsSync(absPath) && !existsSync(archivedPath)) {
        orphanedPaths.push(path);
      }
    }

    if (orphanedPaths.length > 0) {
      const ph = orphanedPaths.map(() => "?").join(", ");
      const result = this.db
        .prepare(
          `UPDATE knowledge SET status = 'inactive', updated_at = unixepoch()
           WHERE path IN (${ph}) AND source = 'memory'`
        )
        .run(...orphanedPaths);
      markedInactive = result.changes;
    }

    // Delete chunks inactive for > 30 days
    const staleIds = this.db
      .prepare(
        `SELECT id FROM knowledge WHERE status = 'inactive' AND updated_at < unixepoch() - ?`
      )
      .all(30 * 86400) as Array<{ id: string }>;

    let deleted = 0;
    if (staleIds.length > 0) {
      const ids = staleIds.map((r) => r.id);
      const placeholders = ids.map(() => "?").join(", ");
      this.db.transaction(() => {
        if (this.vectorEnabled) {
          this.db.prepare(`DELETE FROM knowledge_vec WHERE id IN (${placeholders})`).run(...ids);
        }
        this.db.prepare(`DELETE FROM knowledge WHERE id IN (${placeholders})`).run(...ids);
      })();
      deleted = ids.length;
    }

    return { markedInactive, deleted };
  }

  private listMemoryFiles(): string[] {
    const files: string[] = [];

    for (const root of [this.workspaceDir, join(this.workspaceDir, "workspace")]) {
      if (!existsSync(root) || !lstatSync(root).isDirectory()) continue;
      const memoryMd = join(root, "MEMORY.md");
      if (existsSync(memoryMd) && lstatSync(memoryMd).isFile()) files.push(memoryMd);

      const memoryDir = join(root, "memory");
      if (!existsSync(memoryDir) || !lstatSync(memoryDir).isDirectory()) continue;
      for (const entry of readdirSync(memoryDir, { withFileTypes: true })) {
        if (entry.isFile() && entry.name.endsWith(".md")) files.push(join(memoryDir, entry.name));
      }
    }

    return files;
  }

  private getMemoryType(relPath: string): "semantic" | "episodic" | "procedural" {
    relPath = relPath.replace(/^workspace\//, "");
    if (relPath === "MEMORY.md") return "procedural";
    if (/^memory\/(\d{4}-\d{2}-\d{2}|consolidated-)/.test(relPath)) return "episodic";
    return "semantic";
  }

  private trackAccess(results: HybridSearchResult[]): void {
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
        // Access metadata is best-effort and must not affect search results.
      }
    });
  }

  /**
   * Chunk markdown content with structure awareness.
   * Respects heading boundaries, code blocks, and list groups.
   * Target: KNOWLEDGE_CHUNK_SIZE chars, hard max: 2x target.
   */
  private chunkMarkdown(content: string, path: string): KnowledgeChunk[] {
    const lines = content.split("\n");
    const chunks: KnowledgeChunk[] = [];
    const targetSize = KNOWLEDGE_CHUNK_SIZE;
    const hardMax = targetSize * 2;

    let currentChunk = "";
    let startLine = 1;
    let currentLine = 1;
    let inCodeBlock = false;
    let overlapPrefix = "";

    const flushChunk = () => {
      const text = currentChunk.trim();
      if (text.length > 0) {
        chunks.push({
          id: hashText(`${path}:${startLine}:${currentLine - 1}`),
          source: "memory",
          path,
          text,
          startLine,
          endLine: currentLine - 1,
          hash: hashText(text),
        });
        const nonEmpty = text.split("\n").filter((l) => l.trim());
        overlapPrefix = nonEmpty.length > 0 ? nonEmpty.slice(-2).join("\n") + "\n" : "";
      }
      currentChunk = overlapPrefix;
      startLine = currentLine;
    };

    for (const line of lines) {
      if (line.trimStart().startsWith("```")) {
        inCodeBlock = !inCodeBlock;
      }

      if (!inCodeBlock && currentChunk.length >= targetSize) {
        const isHeading = /^#{1,6}\s/.test(line);
        const isBlankLine = line.trim() === "";
        const isHorizontalRule = /^(-{3,}|\*{3,}|_{3,})\s*$/.test(line.trim());

        if (isHeading) {
          flushChunk();
        } else if ((isBlankLine || isHorizontalRule) && currentChunk.length >= targetSize) {
          currentChunk += line + "\n";
          currentLine++;
          flushChunk();
          continue;
        } else if (currentChunk.length >= hardMax) {
          flushChunk();
        }
      }

      currentChunk += line + "\n";
      currentLine++;
    }

    flushChunk();
    return chunks;
  }
}
