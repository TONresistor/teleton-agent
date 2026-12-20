import type { AgentResponse, AgentRuntime, ProcessMessageOptions } from "./agent/runtime.js";
import type { ToolContext } from "./agent/tools/types.js";
import { getRecurringTaskStore } from "./memory/agent/recurring-tasks.js";
import type { Task } from "./memory/agent/tasks.js";
import type { ITelegramBridge } from "./telegram/bridge-interface.js";
import type { Config } from "./config/schema.js";
import type { TelegramMessage } from "./telegram/bridge.js";
import {
  registerTaskHandler,
  TaskDependencyResolver,
} from "./telegram/task-dependency-resolver.js";
import { getErrorMessage } from "./utils/errors.js";
import { createLogger } from "./utils/logger.js";
import { isSilentReply } from "./constants/tokens.js";
import { sentSuccessfullyToChat } from "./agent/telegram-send-state.js";

const log = createLogger("ScheduledTaskHandler");

export class ScheduledTaskHandler {
  private dependencyResolver: TaskDependencyResolver | null = null;

  constructor(
    private agent: AgentRuntime,
    private bridge: ITelegramBridge,
    private config: Config
  ) {
    registerTaskHandler(bridge, this);
  }

  updateConfig(config: Config): void {
    this.config = config;
    this.dependencyResolver = null;
  }

  async execute(
    message: Pick<TelegramMessage, "id" | "chatId" | "text" | "timestamp">
  ): Promise<void> {
    // Hoist all dynamic imports to top of function
    const { getTaskStore } = await import("./memory/agent/tasks.js");
    const { getDatabase } = await import("./memory/index.js");

    const db = getDatabase().getDb();
    const taskStore = getTaskStore(db);

    // Extract task ID from format: [TASK:uuid] description
    const match = message.text.match(/^\[TASK:([^\]]+)\]/);
    if (!match) {
      log.warn(
        { messageId: message.id, messageLength: message.text.length },
        "Invalid task format"
      );
      return;
    }

    const taskId = match[1];

    try {
      const task = taskStore.getTask(taskId);

      if (!task) {
        log.warn(`Task ${taskId} not found in database`);
        await this.bridge.sendMessage({
          chatId: message.chatId,
          text: `⚠️ Task ${taskId} not found. It may have been deleted.`,
          replyToId: message.id,
        });
        return;
      }

      // Skip cancelled tasks (e.g. cancelled via WebUI or admin)
      if (task.status !== "pending") {
        log.info(`Task ${taskId} already ${task.status}, skipping`);
        return;
      }

      // Legacy rows did not persist their creator. Never substitute the Saved
      // Messages sender (the owner account), because that elevates authority.
      if (
        task.originSenderId === undefined ||
        task.originChatId === undefined ||
        task.originIsGroup === undefined
      ) {
        const reason = "Scheduled task is missing creator authority; recreate it before execution";
        taskStore.failTask(taskId, reason);
        await this.bridge.sendMessage({
          chatId: message.chatId,
          text: `⚠️ Task "${task.description}" was blocked: missing creator authority. Recreate the task.`,
          replyToId: message.id,
        });
        return;
      }

      // Check if all dependencies are satisfied
      if (!taskStore.canExecute(taskId)) {
        log.warn(`Task ${taskId} cannot execute yet - dependencies not satisfied`);
        await this.bridge.sendMessage({
          chatId: message.chatId,
          text: `⏳ Task "${task.description}" is waiting for parent tasks to complete.`,
          replyToId: message.id,
        });
        return;
      }

      // Mark task as in_progress
      if (!taskStore.startTask(taskId)) return;

      // Get parent task results for context
      const parentResults = taskStore.getParentResults(taskId);

      // Build tool context
      const toolContext = {
        bridge: this.bridge,
        db,
        chatId: task.originChatId,
        isGroup: task.originIsGroup,
        senderId: task.originSenderId,
        config: this.config,
      };

      const response = await this.runTask(
        task,
        toolContext,
        {
          userName: "self-scheduled-task",
          timestamp: message.timestamp.getTime(),
          messageId: message.id,
        },
        parentResults
      );

      await this.deliverResponse(response, message.chatId, message.id);

      // Mark task as done if agent responded successfully
      taskStore.completeTask(taskId, response.content);

      log.info({ taskId }, "Executed scheduled task");

      // Initialize dependency resolver if needed
      if (!this.dependencyResolver) {
        this.dependencyResolver = new TaskDependencyResolver(taskStore, this.bridge, this.config);
      }

      // Trigger any dependent tasks
      await this.dependencyResolver.onTaskComplete(taskId);
    } catch (error) {
      log.error({ err: error }, "Error handling scheduled task");

      // Try to mark task as failed and cascade to dependents
      try {
        taskStore.failTask(taskId, getErrorMessage(error));

        // Initialize resolver if needed
        if (!this.dependencyResolver) {
          this.dependencyResolver = new TaskDependencyResolver(taskStore, this.bridge, this.config);
        }

        // Cascade failure to dependents
        await this.dependencyResolver.onTaskFail(taskId);
      } catch (innerError) {
        log.debug({ error: getErrorMessage(innerError) }, "Failed to update task status");
      }
    }
  }

  async executeRecurring(task: Task): Promise<void> {
    const { getTaskStore } = await import("./memory/agent/tasks.js");
    const { getDatabase } = await import("./memory/index.js");
    const db = getDatabase().getDb();
    const tasks = getTaskStore(db);

    try {
      const { originSenderId, originChatId, originIsGroup } = task;
      if (
        !originSenderId ||
        !originChatId ||
        originIsGroup === undefined ||
        !this.config.telegram.admin_ids.includes(originSenderId)
      ) {
        throw new Error("The recurring task creator is no longer authorized");
      }

      const { group_policy, dm_policy, group_allow_from } = this.config.telegram;
      const policy = originIsGroup ? group_policy : dm_policy;
      if (
        policy === "disabled" ||
        (originIsGroup &&
          policy === "allowlist" &&
          !group_allow_from.includes(Number(originChatId)))
      ) {
        throw new Error("The recurring task's originating chat is no longer allowed");
      }

      if (!task.payload) {
        const sent = await this.bridge.sendMessage({
          chatId: originChatId,
          text: task.description,
        });
        if (!Number.isInteger(sent.id) || sent.id <= 0) {
          throw new Error("Telegram did not confirm delivery of the recurring reminder");
        }
        tasks.completeTask(task.id, task.description);
        log.info({ taskId: task.id, messageId: sent.id }, "Delivered recurring reminder");
        return;
      }

      const context = {
        bridge: this.bridge,
        db,
        chatId: originChatId,
        isGroup: originIsGroup,
        senderId: originSenderId,
        config: this.config,
      };
      const response = await this.runTask(task, context, {
        userName: "recurring-task",
        timestamp: Date.now(),
        turnId: `recurring-task:${task.id}`,
      });

      await this.deliverResponse(response, originChatId);
      tasks.completeTask(task.id, response.content);
      log.info({ taskId: task.id }, "Executed recurring task occurrence");
    } catch (error) {
      tasks.failTask(task.id, getErrorMessage(error));
      log.error({ err: error, taskId: task.id }, "Recurring task occurrence failed");
    } finally {
      // A manual retry can temporarily hide a due schedule from the runner.
      if (task.createdBy?.startsWith("retry:")) getRecurringTaskStore(db).notify();
    }
  }

  private async deliverResponse(
    response: AgentResponse,
    chatId: string,
    replyToId?: number
  ): Promise<void> {
    if (
      !response.content.trim() ||
      isSilentReply(response.content) ||
      response.toolCalls?.some((call) => sentSuccessfullyToChat(call, chatId))
    )
      return;
    const sent = await this.bridge.sendMessage({ chatId, text: response.content, replyToId });
    if (!Number.isInteger(sent.id) || sent.id <= 0) {
      throw new Error("Telegram did not confirm delivery of the task response");
    }
  }

  private async runTask(
    task: Task,
    context: ToolContext & { chatId: string; isGroup: boolean },
    turn: Pick<ProcessMessageOptions, "userName" | "timestamp" | "messageId" | "turnId">,
    parentResults?: Array<{ taskId: string; description: string; result: unknown }>
  ) {
    const { executeScheduledTask } = await import("./telegram/task-executor.js");
    const registry = this.agent.getToolRegistry();
    if (!registry) throw new Error("Tool registry not available");
    const prompt = await executeScheduledTask(task, this.agent, context, registry, parentResults, {
      failOnToolError: true,
    });
    const response = await this.agent.processMessage({
      ...turn,
      chatId: context.chatId,
      isGroup: context.isGroup,
      userMessage: prompt,
      toolContext: context,
    });
    // Never publish partial output or unblock dependents on an interrupted turn.
    if (response.status !== "completed") {
      throw new Error(`Agent task did not complete: ${response.stopReason}`);
    }
    return response;
  }
}
