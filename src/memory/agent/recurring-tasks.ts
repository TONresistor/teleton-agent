import type Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import { getTaskStore } from "./tasks.js";
import { nextOccurrence, type Recurrence } from "./recurrence.js";

type Status = "active" | "paused" | "cancelled";
type TaskOwner = { senderId: number; chatId: string };
type TaskTemplate = {
  description: string;
  priority: number;
  payload?: string;
  reason?: string;
  originSenderId: number;
  originChatId: string;
  originIsGroup: boolean;
};

interface ScheduleRow {
  id: string;
  task_json: string;
  recurrence_json: string;
  status: Status;
  next_run_at: number;
}

const eligibleSchedule = `status = 'active'
  AND json_extract(task_json, '$.originChatId') NOT IN (SELECT value FROM json_each(?))
  AND NOT EXISTS (
  SELECT 1 FROM recurring_task_runs r JOIN tasks t ON t.id = r.task_id
  WHERE r.recurring_task_id = recurring_tasks.id AND t.status = 'in_progress'
)`;

function describe(row: ScheduleRow) {
  const task: TaskTemplate = JSON.parse(row.task_json);
  return {
    id: row.id,
    description: task.description,
    status: row.status,
    recurrence: JSON.parse(row.recurrence_json) as Recurrence,
    nextRunAt: row.status === "active" ? new Date(row.next_run_at * 1000).toISOString() : null,
  };
}

class RecurringTaskStore {
  private readonly listeners = new Set<() => void>();

  constructor(private readonly db: Database.Database) {}

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify() {
    for (const listener of this.listeners) listener();
  }

  create(task: TaskTemplate, recurrence: Recurrence, now = Math.floor(Date.now() / 1000)) {
    const row: ScheduleRow = {
      id: randomUUID(),
      task_json: JSON.stringify(task),
      recurrence_json: JSON.stringify(recurrence),
      status: "active",
      next_run_at: nextOccurrence(recurrence, now),
    };
    this.db
      .prepare(
        `INSERT INTO recurring_tasks (id, task_json, recurrence_json, status, next_run_at)
       VALUES (@id, @task_json, @recurrence_json, @status, @next_run_at)`
      )
      .run(row);
    this.notify();
    return describe(row);
  }

  list(owner?: TaskOwner) {
    const filter = owner
      ? `WHERE json_extract(task_json, '$.originSenderId') = ?
         AND json_extract(task_json, '$.originChatId') = ? AND status != 'cancelled'`
      : "";
    const rows = this.db
      .prepare(`SELECT * FROM recurring_tasks ${filter} ORDER BY status, next_run_at, id`)
      .all(...(owner ? [owner.senderId, owner.chatId] : [])) as ScheduleRow[];
    return rows.map(describe);
  }

  getRuns(id: string) {
    if (!this.get(id)) return undefined;
    const rows = this.db
      .prepare(
        `SELECT t.id, t.status, t.result, t.error, r.scheduled_for, t.completed_at
      FROM recurring_task_runs r JOIN tasks t ON r.task_id = t.id
      WHERE r.recurring_task_id = ? ORDER BY r.scheduled_for DESC LIMIT 50`
      )
      .all(id) as Array<{
      id: string;
      status: string;
      result: string | null;
      error: string | null;
      scheduled_for: number;
      completed_at: number | null;
    }>;
    return rows.map((row) => ({
      id: row.id,
      status: row.status,
      result: row.result,
      error: row.error,
      scheduledFor: new Date(row.scheduled_for * 1000).toISOString(),
      completedAt:
        row.completed_at === null ? null : new Date(row.completed_at * 1000).toISOString(),
    }));
  }

  isActiveRun(taskId: string): boolean {
    return Boolean(
      this.db
        .prepare(
          `SELECT 1 FROM recurring_task_runs r JOIN tasks t ON r.task_id = t.id
      WHERE r.task_id = ? AND t.status = 'in_progress'`
        )
        .get(taskId)
    );
  }

  setStatus(id: string, status: Status, owner?: TaskOwner) {
    const row = this.db
      .transaction(() => {
        const current = this.get(id);
        if (!current) return undefined;
        if (owner) {
          const task: TaskTemplate = JSON.parse(current.task_json);
          if (task.originSenderId !== owner.senderId || task.originChatId !== owner.chatId)
            return undefined;
        }
        if (current.status === "cancelled" || current.status === status) return current;

        const now = Math.floor(Date.now() / 1000);
        const next =
          status === "active" && current.next_run_at <= now
            ? this.advance(current, now)
            : current.next_run_at;
        this.db
          .prepare("UPDATE recurring_tasks SET status = ?, next_run_at = ? WHERE id = ?")
          .run(status, next, id);
        return { ...current, status, next_run_at: next };
      })
      .immediate();
    if (row) this.notify();
    return row && describe(row);
  }

  skipMissed(now: number): void {
    this.db
      .transaction(() => {
        const rows = this.db
          .prepare("SELECT * FROM recurring_tasks WHERE status = 'active' AND next_run_at < ?")
          .all(now) as ScheduleRow[];
        const update = this.db.prepare("UPDATE recurring_tasks SET next_run_at = ? WHERE id = ?");
        for (const row of rows) update.run(this.advance(row, now), row.id);
      })
      .immediate();
  }

  nextDue(busyChats: string[] = []): number | undefined {
    const row = this.db
      .prepare(
        `SELECT next_run_at FROM recurring_tasks WHERE ${eligibleSchedule}
      ORDER BY next_run_at LIMIT 1`
      )
      .get(JSON.stringify(busyChats)) as { next_run_at: number } | undefined;
    return row?.next_run_at;
  }

  claimDue(now: number, busyChats: string[] = []) {
    return this.db
      .transaction(() => {
        const row = this.db
          .prepare(
            `SELECT * FROM recurring_tasks WHERE ${eligibleSchedule}
        AND next_run_at <= ? ORDER BY next_run_at, id LIMIT 1`
          )
          .get(JSON.stringify(busyChats), now) as ScheduleRow | undefined;
        if (!row) return undefined;

        const task: TaskTemplate = JSON.parse(row.task_json);
        const tasks = getTaskStore(this.db);
        const occurrence = tasks.createTask({
          ...task,
          createdBy: `telegram:${task.originSenderId}`,
          scheduledFor: new Date(row.next_run_at * 1000),
        });
        this.db
          .prepare("INSERT INTO recurring_task_runs VALUES (?, ?, ?)")
          .run(row.id, row.next_run_at, occurrence.id);
        const claimed = tasks.startTask(occurrence.id);
        if (!claimed) throw new Error("Could not claim recurring task occurrence");
        this.db
          .prepare("UPDATE recurring_tasks SET next_run_at = ? WHERE id = ?")
          .run(this.advance(row, now), row.id);
        return claimed;
      })
      .immediate();
  }

  private get(id: string): ScheduleRow | undefined {
    return this.db.prepare("SELECT * FROM recurring_tasks WHERE id = ?").get(id) as
      ScheduleRow | undefined;
  }

  private advance(row: ScheduleRow, now: number): number {
    return nextOccurrence(JSON.parse(row.recurrence_json) as Recurrence, now, row.next_run_at);
  }
}

const stores = new WeakMap<Database.Database, RecurringTaskStore>();

export function getRecurringTaskStore(db: Database.Database) {
  let store = stores.get(db);
  if (!store) {
    store = new RecurringTaskStore(db);
    stores.set(db, store);
  }
  return store;
}
