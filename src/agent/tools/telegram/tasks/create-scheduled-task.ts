import { parseScheduleDate } from "./schedule-date.js";
import { Type } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";
import type { Tool, ToolExecutor, ToolResult, ToolContext } from "../../types.js";
import { Api } from "telegram";
import { randomLong, toLong } from "../../../../utils/gramjs-bigint.js";
import { MAX_DEPENDENTS_PER_TASK } from "../../../../constants/limits.js";
import { getErrorMessage } from "../../../../utils/errors.js";
import { createLogger } from "../../../../utils/logger.js";
import { TaskDependencyResolver } from "../../../../telegram/task-dependency-resolver.js";
import { getClient } from "../../../../sdk/telegram-utils.js";
import { recurrenceSchema, type Recurrence } from "../../../../memory/agent/recurrence.js";
import { getRecurringTaskStore } from "../../../../memory/agent/recurring-tasks.js";

const log = createLogger("Tools");

/**
 * Parameters for telegram_create_scheduled_task tool
 */
interface CreateScheduledTaskParams {
  description: string;
  scheduleDate?: string;
  scheduleInSeconds?: number;
  recurrence?: Recurrence;
  payload?: string;
  reason?: string;
  priority?: number;
  dependsOn?: string[];
}

/**
 * Tool definition for creating scheduled tasks
 *
 * Examples:
 *
 * 1. Simple tool call (auto-executed):
 *    {
 *      description: "Check GRAM price",
 *      scheduleDate: "2024-12-25T10:00:00Z",
 *      payload: '{"type":"tool_call","tool":"ton_get_price","params":{},"condition":"price > 5"}',
 *      reason: "Monitor for trading opportunity"
 *    }
 *
 * 2. Complex agent task (multi-step):
 *    {
 *      description: "Trade if conditions met",
 *      scheduleDate: "2024-12-25T15:00:00Z",
 *      payload: '{"type":"agent_task","instructions":"1. Check GRAM price\\n2. If > $5, swap 50 GRAM to USDT","context":{"maxAmount":50}}',
 *      reason: "Automated trading strategy"
 *    }
 *
 * 3. Simple reminder (no payload):
 *    {
 *      description: "Review trading performance this week",
 *      scheduleDate: "2024-12-31T18:00:00Z",
 *      reason: "Weekly review"
 *    }
 */
export const telegramCreateScheduledTaskTool: Tool = {
  name: "telegram_create_scheduled_task",
  description:
    "Schedule a one-off or recurring task. To send fixed text on each occurrence, put the exact text in description and omit payload. Use an agent_task for multi-step work, or a tool_call for a read-only tool.",
  parameters: Type.Object({
    description: Type.String({
      description:
        "Task description, or the exact message to send for a recurring reminder without a payload.",
    }),
    scheduleInSeconds: Type.Optional(
      Type.Number({
        description:
          "Delay in seconds until a single execution, e.g. 'in 2 hours'. For repeats, use recurrence.",
        minimum: 1,
      })
    ),
    scheduleDate: Type.Optional(
      Type.String({
        description:
          "Absolute execution time, ISO 8601. IMPORTANT: must be UTC ('Z' suffix) or carry an explicit offset (e.g. '+02:00'). Message timestamps are shown in LOCAL time, so do NOT copy the local wall-clock and append 'Z' — that shifts the task by your UTC offset. For relative delays use scheduleInSeconds. Optional if dependsOn is provided.",
      })
    ),
    recurrence: Type.Optional(recurrenceSchema),
    payload: Type.Optional(
      Type.String({
        description: `JSON payload defining task execution. Two types:

1. Read-only tool call (auto-executed, result fed to you):
   {"type":"tool_call","tool":"ton_get_price","params":{},"condition":"price > 5"}

2. Complex agent task (you execute step-by-step):
   {"type":"agent_task","instructions":"1. Check price\\n2. If > $5, swap 50 GRAM","context":{"chatId":"123"}}

3. Skip on parent failure (continues even if parent fails):
   {"type":"agent_task","instructions":"Send daily report","skipOnParentFailure":false}

For recurring fixed messages, omit payload and put the exact message text in description. Never use telegram_send_message as a direct tool_call.`,
      })
    ),
    reason: Type.Optional(
      Type.String({
        description: "Why you're scheduling this task (helps with context when executing)",
      })
    ),
    priority: Type.Optional(
      Type.Number({
        description: "Task priority (0-10, higher = more important)",
        minimum: 0,
        maximum: 10,
      })
    ),
    dependsOn: Type.Optional(
      Type.Array(Type.String(), {
        description:
          "Array of parent task IDs that must complete before this task executes. When dependencies are provided, task executes automatically when all parents are done (scheduleDate is ignored).",
      })
    ),
  }),
};

function resolveSchedule({
  recurrence,
  scheduleDate,
  scheduleInSeconds,
  dependsOn,
}: CreateScheduledTaskParams): number | undefined {
  if (recurrence !== undefined) {
    if (!Value.Check(recurrenceSchema, recurrence))
      throw new Error(
        "Invalid recurrence. Use daily with HH:mm and an IANA timezone, or interval with everySeconds (at least 60)."
      );
    if (scheduleDate !== undefined || scheduleInSeconds !== undefined || dependsOn?.length)
      throw new Error("Use recurrence by itself, without one-off timing or task dependencies.");
    return;
  }
  const now = Math.floor(Date.now() / 1000);
  if (scheduleInSeconds !== undefined) {
    if (!Number.isFinite(scheduleInSeconds) || scheduleInSeconds < 1)
      throw new Error("scheduleInSeconds must be a positive number of seconds");
    return now + Math.floor(scheduleInSeconds);
  }
  if (!scheduleDate) {
    if (dependsOn?.length) return;
    throw new Error("Provide recurrence, scheduleInSeconds, scheduleDate, or dependsOn");
  }
  const timestamp = /^\d{10}$/.test(scheduleDate)
    ? Number(scheduleDate)
    : Math.floor(parseScheduleDate(scheduleDate) / 1000);
  if (timestamp <= now) throw new Error("Schedule date must be in the future");
  return timestamp;
}

function validatePayload(
  payload: string | undefined,
  context: ToolContext
): ToolResult | undefined {
  if (!payload) return;
  try {
    const parsed = JSON.parse(payload);
    if (!parsed.type || !["tool_call", "agent_task"].includes(parsed.type)) {
      return {
        success: false,
        error: 'Payload must have type "tool_call" or "agent_task"',
      };
    }

    // Validate tool_call payload
    if (parsed.type === "tool_call") {
      if (!parsed.tool || typeof parsed.tool !== "string") {
        return {
          success: false,
          error: 'tool_call payload requires "tool" field (string)',
        };
      }
      if (parsed.params !== undefined && typeof parsed.params !== "object") {
        return {
          success: false,
          error: 'tool_call payload "params" must be an object',
        };
      }
      if (context.getToolCategory?.(parsed.tool) !== "data-bearing") {
        return {
          success: false,
          error:
            "Scheduled tool_call requires a registered read-only tool. For fixed recurring messages, put the message text in description and omit payload. Use agent_task for other actions.",
        };
      }
    }

    // Validate agent_task payload
    if (parsed.type === "agent_task") {
      if (!parsed.instructions || typeof parsed.instructions !== "string") {
        return {
          success: false,
          error: 'agent_task payload requires "instructions" field (string)',
        };
      }
      if (parsed.instructions.length < 5) {
        return {
          success: false,
          error: "Instructions too short (min 5 characters)",
        };
      }
      if (parsed.context !== undefined && typeof parsed.context !== "object") {
        return {
          success: false,
          error: 'agent_task payload "context" must be an object',
        };
      }
    }
  } catch {
    return {
      success: false,
      error: "Invalid JSON payload",
    };
  }
}

async function scheduleTelegramMessage(
  context: ToolContext,
  taskId: string,
  description: string,
  scheduleTimestamp: number
): Promise<number> {
  let scheduledMessageId: number | undefined;
  const gramJsClient = getClient(context.bridge);

  // Get "me" entity for Saved Messages
  const me = await gramJsClient.getMe();

  const taskMessage = `[TASK:${taskId}] ${description}`;

  const randomId = BigInt.asIntN(64, randomLong());
  const result = await gramJsClient.invoke(
    new Api.messages.SendMessage({
      peer: me,
      message: taskMessage,
      scheduleDate: scheduleTimestamp,
      randomId: toLong(randomId),
    })
  );

  const updates =
    result instanceof Api.Updates || result instanceof Api.UpdatesCombined
      ? result.updates
      : result instanceof Api.UpdateShort
        ? [result.update]
        : [];
  if (result instanceof Api.UpdateShortSentMessage) scheduledMessageId = result.id;
  for (const update of updates) {
    if (
      update instanceof Api.UpdateMessageID &&
      update.randomId?.toString() === randomId.toString()
    ) {
      scheduledMessageId = update.id;
      break;
    }
    if (
      update instanceof Api.UpdateNewScheduledMessage &&
      update.message instanceof Api.Message &&
      update.message.message === taskMessage
    ) {
      scheduledMessageId = update.message.id;
    }
  }
  if (!scheduledMessageId || scheduledMessageId < 0) {
    throw new Error("Telegram did not confirm the scheduled message");
  }
  return scheduledMessageId;
}

/**
 * Executor for telegram_create_scheduled_task tool
 */
export const telegramCreateScheduledTaskExecutor: ToolExecutor<CreateScheduledTaskParams> = async (
  params,
  context
): Promise<ToolResult> => {
  try {
    const { description, recurrence, payload, reason, priority, dependsOn } = params;

    const scheduleTimestamp = resolveSchedule(params);

    const invalidPayload = validatePayload(payload, context);
    if (invalidPayload) return invalidPayload;

    // 1. Create task in TaskStore
    if (!context.db) {
      return {
        success: false,
        error: "Database not available",
      };
    }

    if (recurrence) {
      if (!payload && !description.trim()) {
        return { success: false, error: "A recurring reminder needs message text in description." };
      }
      if (!context.senderId || !context.chatId || context.isGroup === undefined) {
        return { success: false, error: "Recurring tasks need the creator and chat context." };
      }
      const task = getRecurringTaskStore(context.db).create(
        {
          description,
          priority: priority ?? 0,
          payload,
          reason,
          originSenderId: context.senderId,
          originChatId: context.chatId,
          originIsGroup: context.isGroup,
        },
        recurrence
      );
      return {
        success: true,
        data: { taskId: task.id, recurrence: task.recurrence, nextRunAt: task.nextRunAt },
      };
    }

    const { getTaskStore } = await import("../../../../memory/agent/tasks.js");
    const taskStore = getTaskStore(context.db);

    // Security: Validate that adding this task won't exceed dependent limit for any parent
    if (dependsOn && dependsOn.length > 0) {
      for (const parentId of dependsOn) {
        const parent = taskStore.getTask(parentId);
        if (!parent || parent.status === "failed" || parent.status === "cancelled") {
          return {
            success: false,
            error: `Parent task ${parentId} is missing, failed or cancelled`,
          };
        }
        const existingDependents = taskStore.getDependents(parentId);
        if (existingDependents.length >= MAX_DEPENDENTS_PER_TASK) {
          return {
            success: false,
            error: `Parent task ${parentId} already has ${existingDependents.length} dependents (max: ${MAX_DEPENDENTS_PER_TASK})`,
          };
        }
      }
    }

    const task = context.db.transaction(() =>
      taskStore.createTask({
        description,
        priority: priority ?? 0,
        createdBy: `telegram:${context.senderId}`,
        scheduledFor: scheduleTimestamp ? new Date(scheduleTimestamp * 1000) : undefined,
        payload,
        reason,
        originSenderId: context.senderId,
        originChatId: context.chatId,
        originIsGroup: context.isGroup,
        dependsOn,
      })
    )();

    // 2. Schedule Telegram message with [TASK:uuid] format (only if not dependent on other tasks)

    if (dependsOn && dependsOn.length > 0) {
      // A completed parent will not emit another completion event.
      if (taskStore.canExecute(task.id)) {
        const resolver = new TaskDependencyResolver(taskStore, context.bridge, context.config);
        if (!(await resolver.triggerTask(task.id))) {
          return { success: false, error: `Could not trigger dependent task ${task.id}` };
        }
        return { success: true, data: { taskId: task.id, dependsOn, message: "Task triggered" } };
      }
      return {
        success: true,
        data: {
          taskId: task.id,
          dependsOn,
          message: `Task created: "${description}" (will execute when ${dependsOn.length} parent task(s) complete)`,
        },
      };
    } else if (scheduleTimestamp) {
      let scheduledMessageId: number;
      try {
        scheduledMessageId = await scheduleTelegramMessage(
          context,
          task.id,
          description,
          scheduleTimestamp
        );
        taskStore.confirmSchedule(task.id, scheduledMessageId);
      } catch (error) {
        taskStore.failPendingTask(task.id, getErrorMessage(error));
        throw error;
      }

      return {
        success: true,
        data: {
          taskId: task.id,
          scheduledFor: new Date(scheduleTimestamp * 1000).toISOString(),
          scheduledMessageId,
          message: `Task scheduled: "${description}" at ${new Date(scheduleTimestamp * 1000).toLocaleString()}`,
        },
      };
    }

    // Should never reach here due to validation above
    return {
      success: false,
      error: "Invalid state: no scheduleDate or dependsOn",
    };
  } catch (error) {
    log.error({ err: error }, "Error creating scheduled task");
    return {
      success: false,
      error: getErrorMessage(error),
    };
  }
};
