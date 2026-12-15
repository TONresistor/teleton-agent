import type { getRecurringTaskStore } from "./memory/agent/recurring-tasks.js";
import type { Task } from "./memory/agent/tasks.js";
import { createLogger } from "./utils/logger.js";

const log = createLogger("RecurringTasks");
const MAX_CONCURRENT_RUNS = 4;
const MAX_TIMEOUT_MS = 2_147_483_647;

export class RecurringTaskRunner {
  private timer?: ReturnType<typeof setTimeout>;
  private unsubscribe?: () => void;
  private readonly activeRuns = new Map<string, Promise<void>>();

  constructor(
    private readonly store: ReturnType<typeof getRecurringTaskStore>,
    private readonly execute: (task: Task) => Promise<void>
  ) {}

  start(): void {
    if (this.unsubscribe) return;
    this.store.skipMissed(Math.floor(Date.now() / 1000));
    this.unsubscribe = this.store.subscribe(() => this.arm());
    this.arm();
  }

  async stopAndDrain(): Promise<void> {
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    clearTimeout(this.timer);
    this.timer = undefined;
    await Promise.allSettled(this.activeRuns.values());
  }

  private arm(minDelay = 0): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (!this.unsubscribe || this.activeRuns.size >= MAX_CONCURRENT_RUNS) return;
    const due = this.store.nextDue([...this.activeRuns.keys()]);
    if (due === undefined) return;
    const delay = Math.min(MAX_TIMEOUT_MS, Math.max(minDelay, due * 1000 - Date.now()));
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.runDue();
    }, delay);
    this.timer.unref();
  }

  private runDue(): void {
    try {
      while (this.unsubscribe && this.activeRuns.size < MAX_CONCURRENT_RUNS) {
        const task = this.store.claimDue(Math.floor(Date.now() / 1000), [
          ...this.activeRuns.keys(),
        ]);
        if (!task) break;
        const chat = task.originChatId ?? task.id;
        const run = Promise.resolve()
          .then(() => this.execute(task))
          .catch((error) => {
            log.error({ err: error, taskId: task.id }, "Recurring task execution failed");
          })
          .finally(() => {
            this.activeRuns.delete(chat);
            this.arm();
          });
        this.activeRuns.set(chat, run);
      }
      this.arm();
    } catch (error) {
      log.error({ err: error }, "Recurring task scheduler failed");
      this.arm(1000);
    }
  }
}
