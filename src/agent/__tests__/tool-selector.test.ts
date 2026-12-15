import { describe, expect, it, vi } from "vitest";
import { Type } from "@sinclair/typebox";
import type { Config } from "../../config/schema.js";
import { ToolRegistry } from "../tools/registry.js";
import { enforceProviderToolLimit, selectTools } from "../tool-selector.js";

describe("provider tool limits", () => {
  const tool = (name: string) => ({ name, description: name, parameters: {} });

  it("keeps discovery and artifact paging ahead of ordinary schemas", () => {
    const limited = enforceProviderToolLimit(
      [tool("ordinary_a"), tool("tool_result_read"), tool("ordinary_b"), tool("tool_search")],
      2
    );
    expect(limited.map((entry) => entry.name)).toEqual(["tool_search", "tool_result_read"]);
  });

  it("does not copy or reorder an unlimited set", () => {
    const tools = [tool("ordinary"), tool("tool_search")];
    expect(enforceProviderToolLimit(tools, null)).toBe(tools);
  });
});

describe("hybrid tool discovery", () => {
  function setup() {
    const registry = new ToolRegistry("user");
    const execute = async () => ({ success: true });
    for (const name of ["tool_search", "private", "one", "two", "three", "four"]) {
      registry.register(
        { name, description: name, parameters: Type.Object({}) },
        execute,
        name === "private" ? "dm-only" : "open",
        "both",
        name === "tool_search" ? ["core"] : []
      );
    }
    const search = vi
      .fn()
      .mockResolvedValue(
        ["private", "tool_search", "two", "two", "one", "four", "three"].map((name) => ({ name }))
      );
    registry.setToolIndex({ isIndexed: true, search } as never);
    const select = async (limit: number | null = null, message = "search", enabled = true) => {
      const config = {
        tool_search: { enabled: true },
        tool_rag: { enabled, skip_unlimited_providers: false },
      } as Config;
      const tools = await selectTools(
        config,
        registry,
        message,
        true,
        "group",
        false,
        7,
        limit,
        [0.5]
      );
      return tools?.map((tool) => tool.name);
    };
    return { search, select };
  }

  it("reuses the embedding and adds at most three unique allowed tools in rank order", async () => {
    const { search, select } = setup();
    expect(await select()).toEqual(["tool_search", "two", "one", "four"]);
    expect(search).toHaveBeenCalledExactlyOnceWith("search", [0.5]);
  });

  it("leaves room for tool_search and skips ranking when no spare slots remain", async () => {
    const { search, select } = setup();
    expect(await select(3)).toEqual(["tool_search", "two"]);
    expect(await select(2)).toEqual(["tool_search"]);
    expect(search).toHaveBeenCalledOnce();
  });

  it("keeps the core set for trivial messages, disabled RAG and search failures", async () => {
    const { search, select } = setup();
    expect(await select(null, "merci")).toEqual(["tool_search"]);
    expect(await select(null, "search", false)).toEqual(["tool_search"]);
    expect(search).not.toHaveBeenCalled();
    search.mockRejectedValueOnce(new Error("offline"));
    expect(await select()).toEqual(["tool_search"]);
  });
});
