import {
  telegramCreateScheduledTaskTool,
  telegramCreateScheduledTaskExecutor,
} from "./create-scheduled-task.js";
import {
  telegramManageScheduledTasksExecutor,
  telegramManageScheduledTasksTool,
} from "./manage-scheduled-tasks.js";
import type { ToolEntry } from "../../types.js";

export const tools: ToolEntry[] = [
  {
    tool: telegramCreateScheduledTaskTool,
    executor: telegramCreateScheduledTaskExecutor,
    mode: "user",
    tags: ["automation"],
  },
  {
    tool: telegramManageScheduledTasksTool,
    executor: telegramManageScheduledTasksExecutor,
    mode: "user",
    minimumAccess: "admin",
    tags: ["automation"],
  },
];
