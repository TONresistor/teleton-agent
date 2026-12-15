/**
 * Truncates oversized tool results into a valid JSON summary.
 * Pure function — no side effects, no logging.
 */
export function truncateToolResult(
  result: { success: boolean; data?: unknown; error?: string },
  originalSize: number,
  artifact?: { id: string; sizeBytes: number }
): string {
  const data = result.data as Record<string, unknown> | undefined;
  const summarized: Record<string, unknown> = {
    _truncated: true,
    _originalSize: originalSize,
    _message: "Full data truncated. Use limit parameter for smaller results.",
  };
  if (data?.summary || data?.message) {
    summarized.summary = data.summary || data.message;
  } else if (data && typeof data === "object") {
    for (const [key, value] of Object.entries(data)) {
      if (Array.isArray(value)) {
        summarized[key] = `[${value.length} items]`;
      } else if (typeof value === "string" && value.length > 500) {
        summarized[key] = value.slice(0, 500) + "...[truncated]";
      } else {
        summarized[key] = value;
      }
    }
  }
  if (artifact) {
    summarized._artifact = {
      id: artifact.id,
      size_bytes: artifact.sizeBytes,
      read_with: "tool_result_read",
      hint: "Read the full result in pages with tool_result_read.",
    };
  }
  return serializeToolResult({ success: result.success, data: summarized });
}

export function serializeToolResult(result: {
  success: boolean;
  data?: unknown;
  error?: string;
}): string {
  return JSON.stringify(result, (_key, value) =>
    typeof value === "bigint" ? value.toString() : value
  );
}
