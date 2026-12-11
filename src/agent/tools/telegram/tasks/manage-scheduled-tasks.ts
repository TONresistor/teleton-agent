import { Type, type Static } from "@sinclair/typebox";
import { getRecurringTaskStore } from "../../../../memory/agent/recurring-tasks.js";
import type { Tool, ToolExecutor } from "../../types.js";

const parameters = Type.Object({
  action: Type.Union([
    Type.Literal("list"),
    Type.Literal("pause"),
    Type.Literal("resume"),
    Type.Literal("cancel"),
  ]),
  taskId: Type.Optional(
    Type.String({
      description: "Recurring task ID from the list or creation result. Required except for list.",
    })
  ),
});

const statusByAction = { pause: "paused", resume: "active", cancel: "cancelled" } as const;

export const telegramManageScheduledTasksTool: Tool = {
  name: "telegram_manage_scheduled_tasks",
  description:
    "List, pause, resume, or cancel the requesting admin's recurring tasks and reminders in this chat. To stop a repeating reminder, list the tasks to find its ID, then cancel it.",
  parameters,
};

export const telegramManageScheduledTasksExecutor: ToolExecutor<Static<typeof parameters>> = async (
  { action, taskId },
  { db, senderId, chatId }
) => {
  if (!db || !senderId || !chatId) {
    return {
      success: false,
      error: "Task management needs a database and the requesting chat and sender.",
    };
  }

  const tasks = getRecurringTaskStore(db);
  const owner = { senderId, chatId };
  if (action === "list") return { success: true, data: { tasks: tasks.list(owner) } };
  if (!taskId) return { success: false, error: "Provide a taskId. Use action=list to find it." };

  const status = statusByAction[action];
  const task = tasks.setStatus(taskId, status, owner);
  if (!task)
    return { success: false, error: "No matching recurring task owned by you in this chat." };
  if (task.status !== status) {
    return { success: false, error: "This recurring task was already cancelled." };
  }
  return { success: true, data: { task } };
};
