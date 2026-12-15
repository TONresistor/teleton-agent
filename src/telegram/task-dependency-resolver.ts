import type { Task, TaskStore } from "../memory/agent/tasks.js";
import type { ITelegramBridge, TelegramMessage } from "./bridge-interface.js";
import type { Config } from "../config/schema.js";
import { BATCH_TRIGGER_DELAY_MS } from "../constants/timeouts.js";
import { MAX_DEPENDENTS_PER_TASK } from "../constants/limits.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger("Telegram");

type TaskTrigger = Pick<TelegramMessage, "id" | "chatId" | "text" | "timestamp">;
interface TaskHandler {
  execute(message: TaskTrigger): Promise<void>;
  executeRecurring(task: Task): Promise<void>;
}
const localHandlers = new WeakMap<ITelegramBridge, TaskHandler>();

export function registerTaskHandler(bridge: ITelegramBridge, handler: TaskHandler): void {
  localHandlers.set(bridge, handler);
}

/**
 * Resolves task dependencies and triggers dependent tasks when parents complete
 *
 * When a task completes:
 * 1. Find all tasks that depend on it
 * 2. Check if all their dependencies are satisfied
 * 3. If yes, trigger them by sending a [TASK:uuid] message to Saved Messages
 *
 * Security: Limited to MAX_DEPENDENTS_PER_TASK to prevent DoS attacks
 */
export class TaskDependencyResolver {
  constructor(
    private taskStore: TaskStore,
    private bridge: ITelegramBridge,
    private config?: Config
  ) {}

  /**
   * Called when a task completes successfully
   * Triggers any dependent tasks that are now ready to execute
   *
   * Security: Processes at most MAX_DEPENDENTS_PER_TASK dependents
   * to prevent DoS via mass dependency chains
   */
  async onTaskComplete(completedTaskId: string): Promise<void> {
    try {
      // Find all tasks that depend on this one
      const allDependentIds = this.taskStore.getDependents(completedTaskId);

      if (allDependentIds.length === 0) {
        return; // No dependents
      }

      // Security: Limit number of dependents processed
      const dependentIds = allDependentIds.slice(0, MAX_DEPENDENTS_PER_TASK);
      const truncated = allDependentIds.length > MAX_DEPENDENTS_PER_TASK;

      if (truncated) {
        log.warn(
          `⚠️ Task ${completedTaskId} has ${allDependentIds.length} dependents, ` +
            `only processing first ${MAX_DEPENDENTS_PER_TASK} (security limit)`
        );
      }

      log.info(
        `📊 Task ${completedTaskId} completed. Checking ${dependentIds.length} dependent task(s)...`
      );

      // Collect tasks ready to trigger
      const tasksToTrigger: string[] = [];

      // For each dependent, check if all dependencies are satisfied
      for (const depId of dependentIds) {
        const task = this.taskStore.getTask(depId);

        if (!task) {
          log.warn(`Dependent task ${depId} not found`);
          continue;
        }

        // Skip if already started/completed
        if (task.status !== "pending") {
          continue;
        }

        // Check if all dependencies are satisfied
        if (!this.taskStore.canExecute(depId)) {
          log.info(`⏳ Task ${depId} still waiting for dependencies`);
          continue;
        }

        tasksToTrigger.push(task.id);
      }

      // Trigger tasks with delay between each to avoid rate limits
      for (let i = 0; i < tasksToTrigger.length; i++) {
        if (i > 0) {
          await this.delay(BATCH_TRIGGER_DELAY_MS);
        }
        await this.triggerTask(tasksToTrigger[i]);
      }
    } catch (error) {
      log.error({ err: error }, "Error in dependency resolver");
    }
  }

  /**
   * Utility: delay execution
   */
  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /**
   * Called when a task fails
   * Cancels all dependent tasks (unless they have skipOnParentFailure flag)
   *
   * Security: Processes at most MAX_DEPENDENTS_PER_TASK dependents
   * Cancellation is less risky than triggering but still limited for consistency
   */
  async onTaskFail(failedTaskId: string): Promise<void> {
    try {
      const allDependentIds = this.taskStore.getDependents(failedTaskId);

      if (allDependentIds.length === 0) {
        return;
      }

      // Security: Limit cascade depth
      const dependentIds = allDependentIds.slice(0, MAX_DEPENDENTS_PER_TASK);
      const truncated = allDependentIds.length > MAX_DEPENDENTS_PER_TASK;

      if (truncated) {
        log.warn(
          `⚠️ Task ${failedTaskId} has ${allDependentIds.length} dependents, ` +
            `only cancelling first ${MAX_DEPENDENTS_PER_TASK} (security limit)`
        );
      }

      log.info(
        `❌ Task ${failedTaskId} failed. Cancelling ${dependentIds.length} dependent task(s)...`
      );

      for (const depId of dependentIds) {
        const task = this.taskStore.getTask(depId);

        if (!task || task.status !== "pending") {
          continue;
        }

        // Check if task should skip on parent failure
        let skipOnFailure = true;
        if (task.payload) {
          try {
            const payload = JSON.parse(task.payload);
            skipOnFailure = payload.skipOnParentFailure !== false; // Default true
          } catch {
            // Invalid JSON, use default
          }
        }

        if (skipOnFailure) {
          this.taskStore.cancelTask(depId);
          log.info({ taskId: depId }, "Cancelled dependent task");

          // Recursively cancel dependents
          await this.onTaskFail(depId);
        }
      }
    } catch (error) {
      log.error({ err: error }, "Error handling task failure cascade");
    }
  }

  async retry(id: string, senderId: number, chatId: string): Promise<string> {
    const handler = localHandlers.get(this.bridge);
    if (!handler) throw new Error("Task handler unavailable");
    const retry = this.taskStore.retryFailed(id, senderId, chatId);
    if (retry.status === "in_progress") {
      // The creating turn can hold the same session until this tool returns.
      void handler.executeRecurring(retry).catch((error) => {
        log.error({ err: error, taskId: retry.id }, "Retry dispatch failed");
        this.taskStore.failTask(retry.id, "Retry dispatch failed");
      });
    } else if (!(await this.triggerTask(retry.id))) {
      throw new Error("Could not trigger retry. Check task history.");
    }
    return retry.id;
  }

  /**
   * Trigger a task by sending [TASK:uuid] message to Saved Messages
   */
  async triggerTask(taskId: string): Promise<boolean> {
    const task = this.taskStore.getTask(taskId);
    if (!task || task.status !== "pending") return false;

    try {
      const recipient =
        this.bridge.getMode() === "bot"
          ? this.config?.telegram.admin_ids[0]
          : this.bridge.getOwnUserId();
      if (!recipient) throw new Error("Task trigger recipient unavailable");
      const trigger = { chatId: String(recipient), text: `[TASK:${taskId}] ${task.description}` };
      const sent = await this.bridge.sendMessage(trigger);
      if (!Number.isInteger(sent.id) || sent.id <= 0) {
        throw new Error("Telegram did not confirm the task trigger");
      }
      // Outgoing RPC results may never arrive as NewMessage events. startTask
      // claims once if Telegram echoes the trigger. Never await a nested turn
      // while the creating turn still owns the same session.
      const dispatch = localHandlers.get(this.bridge);
      if (dispatch) {
        void dispatch.execute({ ...trigger, id: sent.id, timestamp: new Date() }).catch((error) => {
          log.error({ err: error, taskId }, "Local task dispatch failed");
          this.taskStore.failPendingTask(taskId, "Local task dispatch failed");
        });
      }
      return true;
    } catch (error) {
      log.error({ err: error }, `Error triggering task ${taskId}`);
      this.taskStore.failPendingTask(taskId, `Failed to trigger: ${error}`);
      return false;
    }
  }
}
