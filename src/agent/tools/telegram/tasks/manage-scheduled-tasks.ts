import { Type, type Static } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";
import { getRecurringTaskStore } from "../../../../memory/agent/recurring-tasks.js";
import { recurrenceSchema } from "../../../../memory/agent/recurrence.js";
import { getTaskStore } from "../../../../memory/agent/tasks.js";
import { TaskDependencyResolver } from "../../../../telegram/task-dependency-resolver.js";
import { isSilentReply } from "../../../../constants/tokens.js";
import { getErrorMessage } from "../../../../utils/errors.js";
import type { Tool, ToolExecutor } from "../../types.js";

const parameters = Type.Object({
  action: Type.Union([
    Type.Literal("list"),
    Type.Literal("pause"),
    Type.Literal("resume"),
    Type.Literal("cancel"),
    Type.Literal("reschedule"),
    Type.Literal("history"),
    Type.Literal("retry"),
  ]),
  taskId: Type.Optional(
    Type.String({
      description:
        "Schedule ID from list. For retry use the failed run ID from history. Optional for history.",
    })
  ),
  recurrence: Type.Optional(recurrenceSchema),
  pauseFrom: Type.Optional(
    Type.String({
      description: "Start of a temporary pause, ISO 8601 with offset. Defaults to now.",
    })
  ),
  pauseUntil: Type.Optional(
    Type.String({
      description:
        "Resume at this instant, ISO 8601 with offset. Omit both dates for indefinite pause.",
    })
  ),
  failedOnly: Type.Optional(
    Type.Boolean({ description: "For history, show only failed attempts, newest first." })
  ),
});

const statusByAction = { pause: "paused", resume: "active", cancel: "cancelled" } as const;

export const telegramManageScheduledTasksTool: Tool = {
  name: "telegram_manage_scheduled_tasks",
  description:
    "Manage your scheduled tasks in this chat. List recurring schedules before changing them. Reschedule with recurrence, preserving the timezone unless requested otherwise. Pause for a window using pauseFrom and pauseUntil. Ask if the target or timezone is unclear. Check history to explain missed reports using recorded evidence only. Retry a specific failed run once only on explicit request. A queued retry is not confirmed delivery.",
  parameters,
};

function epoch(value: string): number {
  if (!/(Z|[+-]\d\d:\d\d)$/i.test(value) || !Number.isFinite(Date.parse(value)))
    throw new Error("Use an ISO 8601 timestamp with a time zone offset.");
  return Math.ceil(Date.parse(value) / 1000);
}

export const telegramManageScheduledTasksExecutor: ToolExecutor<Static<typeof parameters>> = async (
  { action, taskId, recurrence, pauseFrom, pauseUntil, failedOnly },
  { db, senderId, chatId, bridge, config }
) => {
  if (!db || !senderId || !chatId) {
    return {
      success: false,
      error: "Task management needs a database and the requesting chat and sender.",
    };
  }
  const schedules = getRecurringTaskStore(db);
  const owner = { senderId, chatId };
  try {
    if (action === "list") return { success: true, data: { tasks: schedules.list(owner) } };
    if (action === "history") {
      const runs = getTaskStore(db)
        .recentRuns(senderId, chatId, taskId, failedOnly)
        .map((run) => ({
          runId: run.id,
          scheduleId: run.scheduleId,
          description: run.description,
          status: run.status,
          scheduledFor: run.scheduledFor?.toISOString(),
          completedAt: run.completedAt?.toISOString(),
          error: run.error?.slice(0, 500),
          silent: isSilentReply(run.result),
        }));
      return { success: true, data: { runs } };
    }
    if (!taskId) throw new Error("Provide a taskId from list or history.");
    if (action === "retry") {
      const resolver = new TaskDependencyResolver(getTaskStore(db), bridge, config);
      const runId = await resolver.retry(taskId, senderId, chatId);
      return { success: true, data: { runId, status: "queued" } };
    }
    let task;
    if (action === "reschedule") {
      if (!recurrence || !Value.Check(recurrenceSchema, recurrence))
        throw new Error("Provide a valid daily or interval recurrence.");
      task = schedules.reschedule(taskId, recurrence, owner);
    } else if (action === "pause" && (pauseFrom !== undefined || pauseUntil !== undefined)) {
      if (!pauseUntil) throw new Error("A temporary pause needs pauseUntil.");
      const now = Math.floor(Date.now() / 1000);
      const from = pauseFrom === undefined ? now : epoch(pauseFrom);
      const until = epoch(pauseUntil);
      if (until <= Math.max(now, from))
        throw new Error("Pause must end after its start and in the future.");
      task = schedules.pauseBetween(taskId, from, until, owner);
    } else {
      task = schedules.setStatus(taskId, statusByAction[action], owner);
    }
    if (!task) throw new Error("No matching recurring task owned by you in this chat.");
    if (task.status === "cancelled" && action !== "cancel")
      throw new Error("This recurring task was already cancelled.");
    return { success: true, data: { task } };
  } catch (error) {
    return { success: false, error: getErrorMessage(error) };
  }
};
