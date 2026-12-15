import { describe, expect, it, vi } from "vitest";
import {
  executeToolBatch,
  injectDiscoveredTools,
  recordToolResults,
  type ToolExecResult,
  type ToolPlan,
} from "../tool-batch.js";

vi.mock("../../../session/transcript.js", () => ({ appendToTranscript: vi.fn() }));

function discoveryPlan(): ToolPlan {
  return {
    block: {
      type: "toolCall",
      id: "search",
      name: "tool_search",
      arguments: { query: "tools" },
    },
    blocked: false,
    blockReason: "",
    params: { query: "tools" },
  };
}

describe("injectDiscoveredTools", () => {
  it("keeps full schemas for active tools and hooks but omits them from the model context", async () => {
    const plan = discoveryPlan();
    const tool = {
      name: "lookup",
      description: "Look something up",
      parameters: { type: "object" },
    };
    const tools = [{ name: "tool_search", description: "Search", parameters: {} }];
    const result: ToolExecResult = {
      durationMs: 1,
      result: { success: true, data: { tools: [tool], namespaces_searched: [{ name: "test" }] } },
    };
    injectDiscoveredTools([plan], [result], tools);
    const runObservingHook = vi.fn().mockResolvedValue(undefined);
    const messages = await recordToolResults({ runObservingHook } as never, [plan], [result], {
      totalToolCalls: [],
      iterationToolNames: [],
      sessionId: "session",
      chatId: "chat",
      effectiveIsGroup: false,
      db: {} as never,
    });
    expect(tools[1]).toEqual(tool);
    expect(runObservingHook).toHaveBeenCalledWith(
      "tool:after",
      expect.objectContaining({
        result: expect.objectContaining({ data: expect.objectContaining({ tools: [tool] }) }),
      })
    );
    const message = messages[0];
    if (message.role !== "toolResult" || message.content[0].type !== "text")
      throw new Error("Missing tool result");
    expect(JSON.parse(message.content[0].text).data).toEqual({
      tools: [{ name: "lookup" }],
      tools_found: 1,
      namespaces_searched: [{ name: "test" }],
      hint: "These tools are now available. Call them directly.",
    });
  });

  it("respects provider limits and excluded tool names", () => {
    const tools = [{ name: "tool_search", description: "Search", parameters: {} }];
    const result: ToolExecResult = {
      durationMs: 1,
      result: {
        success: true,
        data: {
          tools: [
            { name: "telegram_send_message", description: "Send", parameters: {} },
            { name: "exec_run", description: "Run", parameters: {} },
            { name: "web_search", description: "Search", parameters: {} },
          ],
        },
      },
    };

    const injected = injectDiscoveredTools(
      [discoveryPlan()],
      [result],
      tools,
      2,
      new Set(["telegram_send_message"])
    );

    expect(injected).toBe(1);
    expect(tools.map((tool) => tool.name)).toEqual(["tool_search", "exec_run"]);
    expect(result.contextData).toMatchObject({
      tools_found: 1,
      tools: [{ name: "exec_run" }],
      hint: "These tools are now available. Call them directly.",
    });
  });
});

describe("executeToolBatch scheduling", () => {
  it("rejects non-JSON hook arguments before executing the tool", async () => {
    const execute = vi.fn();
    const hookRunner = {
      runModifyingHook: async (_name: string, event: { params: Record<string, unknown> }) => {
        event.params = { date: new Date() };
      },
    };
    const { execResults } = await executeToolBatch(
      { execute, getToolCategory: () => "data-bearing" } as never,
      hookRunner as never,
      [{ type: "toolCall", id: "invalid", name: "read_tool", arguments: {} }],
      { bridge: {} as never, db: {} as never, chatId: "chat", senderId: 1, isGroup: false },
      "chat",
      false
    );
    expect(execute).not.toHaveBeenCalled();
    expect(execResults[0].result.success).toBe(false);
  });

  it("executes complete batches without a per-turn tool-call limit", async () => {
    const execute = vi.fn(async () => ({ success: true }));
    const calls = Array.from({ length: 25 }, (_, index) => ({
      type: "toolCall" as const,
      id: `call-${index}`,
      name: `read_tool_${index}`,
      arguments: {},
    }));

    const { execResults } = await executeToolBatch(
      { execute, getToolCategory: () => "data-bearing" } as never,
      undefined,
      calls,
      {
        bridge: {} as never,
        db: {} as never,
        chatId: "chat-1",
        senderId: 1,
        isGroup: false,
      },
      "chat-1",
      false
    );

    expect(execute).toHaveBeenCalledTimes(25);
    expect(execResults.every((result) => result.attempted === true)).toBe(true);
  });

  it("does not execute calls blocked by a hook", async () => {
    const execute = vi.fn(async () => ({ success: true }));
    const hookRunner = {
      runModifyingHook: vi.fn(async (_name, event: { params: unknown; block: boolean }) => {
        if ((event.params as { blocked?: boolean }).blocked) event.block = true;
      }),
    };

    const { execResults } = await executeToolBatch(
      { execute, getToolCategory: () => "action" } as never,
      hookRunner as never,
      [
        { type: "toolCall", id: "blocked", name: "first", arguments: { blocked: true } },
        { type: "toolCall", id: "allowed", name: "second", arguments: {} },
      ],
      { bridge: {} as never, db: {} as never, chatId: "chat", senderId: 1, isGroup: false },
      "chat",
      false
    );

    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({ name: "second" }),
      expect.anything()
    );
    expect(execResults.map((result) => result.attempted)).toEqual([false, true]);
  });

  it("serializes actions in model order", async () => {
    let active = 0;
    let maxActive = 0;
    const order: string[] = [];
    const execute = vi.fn(async (call: { name: string }) => {
      active++;
      maxActive = Math.max(maxActive, active);
      order.push(`start:${call.name}`);
      await new Promise((resolve) => setTimeout(resolve, 5));
      order.push(`end:${call.name}`);
      active--;
      return { success: true };
    });
    const registry = {
      execute,
      getToolCategory: () => "action",
    };

    await executeToolBatch(
      registry as never,
      undefined,
      ["create", "update"].map((name) => ({
        type: "toolCall" as const,
        id: name,
        name,
        arguments: {},
      })),
      { bridge: {} as never, db: {} as never, chatId: "chat", senderId: 1, isGroup: false },
      "chat",
      false
    );

    expect(maxActive).toBe(1);
    expect(order).toEqual(["start:create", "end:create", "start:update", "end:update"]);
  });

  it("parallelizes only contiguous data-bearing reads", async () => {
    let activeReads = 0;
    let maxActiveReads = 0;
    const execute = vi.fn(async (call: { name: string }) => {
      if (call.name.startsWith("read")) {
        activeReads++;
        maxActiveReads = Math.max(maxActiveReads, activeReads);
        await new Promise((resolve) => setTimeout(resolve, 5));
        activeReads--;
      }
      return { success: true };
    });
    const registry = {
      execute,
      getToolCategory: (name: string) => (name.startsWith("read") ? "data-bearing" : "action"),
    };

    await executeToolBatch(
      registry as never,
      undefined,
      ["read_a", "read_b", "action", "read_c"].map((name) => ({
        type: "toolCall" as const,
        id: name,
        name,
        arguments: {},
      })),
      { bridge: {} as never, db: {} as never, chatId: "chat", senderId: 1, isGroup: false },
      "chat",
      false
    );

    expect(maxActiveReads).toBe(2);
    expect(execute.mock.calls.map(([call]) => call.name)).toEqual([
      "read_a",
      "read_b",
      "action",
      "read_c",
    ]);
  });
});
