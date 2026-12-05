import type { getRecurringTaskStore } from "./memory/agent/recurring-tasks.js";
import type { Task } from "./memory/agent/tasks.js";
import { createLogger } from "./utils/logger.js";

const log = createLogger("RecurringTasks");
const MAX_TIMEOUT_MS = 2_147_483_647;

export class RecurringTaskRunner {
  private timer?: ReturnType<typeof setTimeout>;
  private unsubscribe?: () => void;
  private activeRun?: Promise<void>;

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
    await this.activeRun;
  }

  private arm(minDelay = 0): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (!this.unsubscribe || this.activeRun) return;
    const due = this.store.nextDue();
    if (due === undefined) return;
    const delay = Math.min(MAX_TIMEOUT_MS, Math.max(minDelay, due * 1000 - Date.now()));
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.activeRun = Promise.resolve().then(() => this.runNext());
    }, delay);
    this.timer.unref();
  }

  private async runNext(): Promise<void> {
    let minDelay = 0;
    try {
      if (!this.unsubscribe) return;
      const task = this.store.claimDue(Math.floor(Date.now() / 1000));
      if (task) await this.execute(task);
    } catch (error) {
      log.error({ err: error }, "Recurring task scheduler failed");
      minDelay = 1000;
    } finally {
      this.activeRun = undefined;
      this.arm(minDelay);
    }
  }
}
