import type { RegisteredTool, ToolContext, ToolResult } from "./types.js";
import { TOOL_EXECUTION_TIMEOUT_MS } from "../../constants/timeouts.js";
import { completeActionExecution, reserveActionExecution } from "../../memory/action-executions.js";
import { getErrorMessage } from "../../utils/errors.js";
import { createLogger } from "../../utils/logger.js";
const log = createLogger("Registry");

export async function executeRegistered(
  toolName: string,
  registered: RegisteredTool,
  validatedArgs: unknown,
  context: ToolContext
): Promise<ToolResult> {
  let actionArgsHash: string | null = null;
  try {
    if (registered.tool.category !== "data-bearing" && context.turnId) {
      const reservation = reserveActionExecution(
        context.db,
        context.turnId,
        toolName,
        validatedArgs
      );
      if (reservation.kind === "replay") return reservation.result;
      if (reservation.kind === "unknown") {
        return {
          success: false,
          error:
            `Action "${toolName}" already started in this turn and its outcome is unknown. ` +
            "Do not retry it automatically; inspect the remote state first.",
        };
      }
      actionArgsHash = reservation.argsHash;
    }

    // Do not race external actions against a timeout: the side effect could
    // continue after a reported failure and invite an unsafe duplicate retry.
    if (registered.tool.category !== "data-bearing") {
      const result = await registered.executor(validatedArgs, context);
      if (actionArgsHash && context.turnId) {
        completeActionExecution(context.db, context.turnId, toolName, actionArgsHash, result);
      }
      return result;
    }

    let timeoutHandle: ReturnType<typeof setTimeout>;
    const result = await Promise.race([
      registered.executor(validatedArgs, context),
      new Promise<never>((_, reject) => {
        timeoutHandle = setTimeout(
          () =>
            reject(
              new Error(`Tool "${toolName}" timed out after ${TOOL_EXECUTION_TIMEOUT_MS / 1000}s`)
            ),
          TOOL_EXECUTION_TIMEOUT_MS
        );
      }),
    ]).finally(() => clearTimeout(timeoutHandle));

    return result;
  } catch (error) {
    log.error({ err: error }, `Error executing tool ${toolName}`);
    const result = {
      success: false,
      error: getErrorMessage(error),
    };
    if (actionArgsHash && context.turnId) {
      completeActionExecution(context.db, context.turnId, toolName, actionArgsHash, result);
    }
    return result;
  }
}
