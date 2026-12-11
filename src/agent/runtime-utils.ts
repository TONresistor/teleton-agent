import type { Context, TextContent, Usage } from "@earendil-works/pi-ai";
import type { CostAwareUsage } from "../providers/openrouter-usage.js";
import { extractToolNames, stripEnvelopePrefix, truncate } from "../utils/pi-message.js";

/** Per-turn usage accumulator (input/output/cache + cost), summed across loop iterations. */
export interface UsageAccumulator {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  totalCost: number;
  costIncomplete?: boolean;
}

/**
 * Accumulate a single iteration's usage into the running per-turn accumulator.
 * Mutates and returns `acc`. Missing cache/cost fields default to 0.
 */
export function addUsage(acc: UsageAccumulator, usage: Usage): UsageAccumulator {
  acc.input += usage.input;
  acc.output += usage.output;
  acc.cacheRead += usage.cacheRead ?? 0;
  acc.cacheWrite += usage.cacheWrite ?? 0;
  acc.totalCost += usage.cost?.total ?? 0;
  if ((usage as CostAwareUsage).costIncomplete) acc.costIncomplete = true;
  return acc;
}

export function isContextOverflowError(errorMessage?: string): boolean {
  if (!errorMessage) return false;
  const lower = errorMessage.toLowerCase();
  return (
    lower.includes("prompt is too long") ||
    lower.includes("context length exceeded") ||
    lower.includes("maximum context length") ||
    lower.includes("too many tokens") ||
    lower.includes("request_too_large") ||
    (lower.includes("exceeds") && lower.includes("maximum")) ||
    (lower.includes("context") && lower.includes("limit"))
  );
}

export function isRateLimitError(errorMessage?: string): boolean {
  if (!errorMessage) return false;
  const lower = errorMessage.toLowerCase();
  return (
    /\b429\b/.test(errorMessage) ||
    /\brate[\s_-]*(?:limit|limited|exceeded)\b/.test(lower) ||
    lower.includes("usage limit") ||
    lower.includes("insufficient_quota") ||
    lower.includes("quota exceeded")
  );
}

export function isServerError(errorMessage?: string): boolean {
  if (!errorMessage) return false;
  return (
    /(?<![a-z0-9_])(?:500|502|503|504|520|524|529)(?![a-z0-9_])/i.test(errorMessage) ||
    /overloaded|internal server error|api_error/i.test(errorMessage) ||
    /upstream[ _]request[ _]failed|upstream_stream_read_error|http\/?2 stream failed/i.test(
      errorMessage
    ) ||
    /stream disconnected before completion|stream ended before a terminal response event|fetch failed/i.test(
      errorMessage
    ) ||
    // Transient streaming-transport drops are retryable: an LLM provider WebSocket
    // closing mid-stream (1012 service restart, 1006 abnormal, 1011 server error)
    // or a dropped socket is not a terminal error — back off and retry.
    errorMessage.includes("WebSocket closed") ||
    errorMessage.includes("ECONNRESET") ||
    errorMessage.includes("socket hang up")
  );
}

export type LlmErrorKind = "context_overflow" | "rate_limit" | "server_error" | "unknown";

/**
 * Single source of truth for LLM error classification. Both the response:error
 * hook (errorCode) and the retry-dispatch switch consume this, so a 529/overloaded
 * can no longer be reported as UNKNOWN to the hook while being retried internally.
 * Precedence matches the control-flow dispatch: overflow → rate-limit → server.
 */
export function classifyLlmError(errorMessage?: string): {
  kind: LlmErrorKind;
  code: "CONTEXT_OVERFLOW" | "RATE_LIMIT" | "PROVIDER_ERROR" | "UNKNOWN";
} {
  if (isContextOverflowError(errorMessage))
    return { kind: "context_overflow", code: "CONTEXT_OVERFLOW" };
  if (isRateLimitError(errorMessage)) return { kind: "rate_limit", code: "RATE_LIMIT" };
  if (isServerError(errorMessage)) return { kind: "server_error", code: "PROVIDER_ERROR" };
  return { kind: "unknown", code: "UNKNOWN" };
}

/**
 * Parse a Retry-After hint (in seconds) from a provider error string, if present.
 * Returns milliseconds; the turn deadline decides whether the full wait fits.
 */
export function parseRetryAfterMs(errorMessage?: string): number | null {
  if (!errorMessage) return null;
  const match =
    errorMessage.match(/retry[-\s]?after[:\s]+(\d+(?:\.\d+)?)/i) ??
    errorMessage.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/i);
  if (!match) return null;
  const seconds = Number(match[1]);
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  return seconds * 1000;
}

export function isTrivialMessage(text: string): boolean {
  const stripped = text.trim();
  if (!stripped) return true;
  if (!/[a-zA-Z0-9а-яА-ЯёЁ]/.test(stripped)) return true;
  const trivial =
    /^(ok|okay|k|oui|non|yes|no|yep|nope|sure|thanks|merci|thx|ty|lol|haha|cool|nice|wow|bravo|top|parfait|d'accord|alright|fine|got it|np|gg)\.?!?$/i;
  return trivial.test(stripped);
}

/** Compact summary of tool params for the iteration log line. */
export function summarizeToolParams(toolName: string, params: Record<string, unknown>): string {
  const MAX = 60;
  let hint = "";

  if (toolName === "exec_run" && typeof params.command === "string") {
    hint = params.command;
  } else if (toolName === "web_fetch" && typeof params.url === "string") {
    hint = params.url;
  } else if (toolName.startsWith("telegram_") && typeof params.message === "string") {
    hint = params.message;
  } else if (typeof params.query === "string") {
    hint = params.query;
  } else if (typeof params.section === "string") {
    hint = params.section;
  }

  if (!hint) return "";
  if (hint.length > MAX) hint = hint.slice(0, MAX) + "…";
  return `(${hint})`;
}

export function enrichRAGQuery(query: string): string {
  if (!query) return query;
  const tags: string[] = [];
  const lower = query.toLowerCase();

  if (/\.ton\b/i.test(query)) tags.push("TON blockchain domain DNS resolution");
  if (/\b(EQ|UQ)[A-Za-z0-9_-]{46}\b/.test(query)) tags.push("TON wallet address blockchain");
  if (/\bt\.me\/nft\/\S+/i.test(query)) tags.push("Telegram unique gift collectible NFT");
  if (/\b(swap|trade|exchange)\b/i.test(query) && /\b(token|jetton|ton|usdt|usdc)\b/i.test(lower)) {
    tags.push("DEX swap jetton trade");
  }
  if (/\b(holdings?|portfolio|balances?|net\s*worth|avoirs?|solde)\b/i.test(query)) {
    tags.push("jetton token balance holdings portfolio wallet GRAM net worth value");
  }
  if (/\bsticker\b/i.test(query)) tags.push("Telegram sticker pack send");
  if (/\b(invoice|deal|payment|escrow)\b/i.test(query)) tags.push("trade deal invoice");
  if (/\b(gift|collectible)\b/i.test(query) && /\b(buy|send|transfer|resale)\b/i.test(query)) {
    tags.push("Telegram gift NFT collectible");
  }

  return tags.length > 0 ? `${query} ${tags.join(" ")}` : query;
}

export function extractContextSummary(context: Context, maxMessages: number = 10): string {
  const recentMessages = context.messages.slice(-maxMessages);
  const summaryParts: string[] = [];

  summaryParts.push("### Session Summary (Auto-saved before overflow reset)\n");

  for (const msg of recentMessages) {
    if (msg.role === "user") {
      const content = typeof msg.content === "string" ? msg.content : "[complex]";
      const body = stripEnvelopePrefix(content);
      summaryParts.push(`- **User**: ${truncate(body, 150)}`);
    } else if (msg.role === "assistant") {
      const textBlocks = msg.content.filter((b): b is TextContent => b.type === "text");
      const toolNames = extractToolNames(msg);

      if (textBlocks.length > 0) {
        const text = textBlocks[0].text || "";
        summaryParts.push(`- **Agent**: ${truncate(text, 150)}`);
      }

      if (toolNames.length > 0) {
        summaryParts.push(`  - *Tools used: ${toolNames.join(", ")}*`);
      }
    } else if (msg.role === "toolResult") {
      const status = msg.isError ? "ERROR" : "OK";
      summaryParts.push(`  - *Tool result: ${msg.toolName} → ${status}*`);
    }
  }

  return summaryParts.join("\n");
}
