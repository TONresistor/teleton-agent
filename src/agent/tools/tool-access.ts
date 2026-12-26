import type { RegisteredTool, RuntimeMode, ToolMode, ToolAccessLevel } from "./types.js";
import type { ModulePermissions } from "./module-permissions.js";
import { TELEGRAM_SEND_TOOLS } from "../../constants/tools.js";

/** Reason a tool is denied for a context — mapped to a user message by execute(). */
type AccessDenial =
  | { kind: "mode"; mode: ToolMode }
  | { kind: "disabled" }
  | { kind: "admin-only" }
  | { kind: "allowlist" }
  | { kind: "dm-only" }
  | { kind: "group-only" }
  | { kind: "guest" }
  | { kind: "module-disabled"; module: string }
  | { kind: "module-admin"; module: string };

export interface AccessContext {
  isGroup: boolean;
  isAdmin: boolean;
  isGuest?: boolean;
  senderId?: number;
  chatId?: string;
}

/** Discovery and execution must apply the same policy. */
export function checkToolAccess(
  name: string,
  ctx: AccessContext,
  {
    tool,
    mode,
    level,
    allowFrom,
    permissions,
  }: {
    tool?: RegisteredTool;
    mode: RuntimeMode;
    level: ToolAccessLevel;
    allowFrom: ReadonlySet<number>;
    permissions: ModulePermissions | null;
  }
): { ok: true } | { ok: false; reason: AccessDenial } {
  const toolMode = tool?.mode;
  if (toolMode && toolMode !== "both" && toolMode !== mode) {
    return { ok: false, reason: { kind: "mode", mode: toolMode } };
  }
  if (ctx.isGuest && TELEGRAM_SEND_TOOLS.has(name)) {
    return { ok: false, reason: { kind: "guest" } };
  }

  // Channel restriction (code-declared, DB cannot override): a "dm-only" tool
  // never runs in a group and a "group-only" tool never runs in a DM. Applies
  // regardless of identity — it gates where the tool runs, not who runs it.
  const channelScope = tool?.scope;
  if (channelScope === "dm-only" && ctx.isGroup) {
    return { ok: false, reason: { kind: "dm-only" } };
  }
  if (channelScope === "group-only" && !ctx.isGroup) {
    return { ok: false, reason: { kind: "group-only" } };
  }

  if (level === "off") return { ok: false, reason: { kind: "disabled" } };
  if (level === "admin" && !ctx.isAdmin) return { ok: false, reason: { kind: "admin-only" } };
  if (level === "allowlist" && !ctx.isAdmin) {
    const allowedSenders = tool?.allowFrom ?? allowFrom;
    if (!ctx.senderId || !allowedSenders.has(ctx.senderId)) {
      return { ok: false, reason: { kind: "allowlist" } };
    }
  }

  if (ctx.isGroup && ctx.chatId && permissions) {
    const module = tool?.module;
    if (module) {
      const mLevel = permissions.getLevel(ctx.chatId, module);
      if (mLevel === "disabled") return { ok: false, reason: { kind: "module-disabled", module } };
      if (mLevel === "admin" && !ctx.isAdmin) {
        return { ok: false, reason: { kind: "module-admin", module } };
      }
    }
  }

  return { ok: true };
}

export function denialMessage(name: string, reason: AccessDenial, mode: RuntimeMode): string {
  switch (reason.kind) {
    case "mode":
      return `Tool "${name}" requires ${reason.mode} mode (current: ${mode})`;
    case "disabled":
      return `Tool "${name}" is currently disabled`;
    case "admin-only":
      return `Tool "${name}" is restricted to admin users`;
    case "allowlist":
      return `Tool "${name}" is restricted to allowed users`;
    case "dm-only":
      return `Tool "${name}" can only be used in a direct message`;
    case "group-only":
      return `Tool "${name}" can only be used in a group`;
    case "guest":
      return `Tool "${name}" is unavailable in guest mode`;
    case "module-disabled":
      return `Module "${reason.module}" is disabled in this group`;
    case "module-admin":
      return `Module "${reason.module}" is restricted to admins in this group`;
  }
}
