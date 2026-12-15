import type Database from "better-sqlite3";
import { randomUUID } from "crypto";
import type { TaskRow } from "../types/db-rows.js";

export type TaskStatus = "pending" | "in_progress" | "done" | "failed" | "cancelled";

export interface Task {
  id: string;
  description: string;
  status: TaskStatus;
  priority: number;
  createdBy?: string;
  createdAt: Date;
  startedAt?: Date;
  completedAt?: Date;
  result?: string;
  error?: string;
  scheduledFor?: Date;
  payload?: string;
  reason?: string;
  scheduledMessageId?: number;
  originSenderId?: number;
  originChatId?: string;
  originIsGroup?: boolean;
}

export class TaskStore {
  constructor(private db: Database.Database) {}

  recoverInterruptedTasks(): number {
    return this.db.transaction(() => {
      const interrupted = this.db
        .prepare(
          `UPDATE tasks SET status = 'failed', completed_at = unixepoch(),
        error = 'Execution interrupted; outcome unknown. Review previous actions before recreating this task.'
        WHERE status = 'in_progress'`
        )
        .run().changes;
      if (interrupted > 0) {
        let changed: number;
        do {
          changed = this.db
            .prepare(
              `UPDATE tasks SET status = 'failed', completed_at = unixepoch(),
            error = 'Parent task failed; recreate after reviewing the interrupted execution.'
            WHERE status = 'pending' AND EXISTS (
              SELECT 1 FROM task_dependencies d JOIN tasks p ON p.id = d.depends_on_task_id
              WHERE d.task_id = tasks.id AND p.status = 'failed'
            )`
            )
            .run().changes;
        } while (changed > 0);
      }
      return interrupted;
    })();
  }

  createTask(task: {
    description: string;
    priority?: number;
    createdBy?: string;
    scheduledFor?: Date;
    payload?: string;
    reason?: string;
    scheduledMessageId?: number;
    originSenderId?: number;
    originChatId?: string;
    originIsGroup?: boolean;
    dependsOn?: string[];
  }): Task {
    const id = randomUUID();
    const now = Math.floor(Date.now() / 1000);

    this.db
      .prepare(
        `
      INSERT INTO tasks (
        id, description, status, priority, created_by, created_at,
        scheduled_for, payload, reason, scheduled_message_id,
        origin_sender_id, origin_chat_id, origin_is_group
      )
      VALUES (?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `
      )
      .run(
        id,
        task.description,
        task.priority ?? 0,
        task.createdBy ?? null,
        now,
        task.scheduledFor ? Math.floor(task.scheduledFor.getTime() / 1000) : null,
        task.payload ?? null,
        task.reason ?? null,
        task.scheduledMessageId ?? null,
        task.originSenderId ?? null,
        task.originChatId ?? null,
        task.originIsGroup === undefined ? null : task.originIsGroup ? 1 : 0
      );

    if (task.dependsOn && task.dependsOn.length > 0) {
      for (const parentId of task.dependsOn) {
        this.addDependency(id, parentId);
      }
    }

    return {
      id,
      description: task.description,
      status: "pending",
      priority: task.priority ?? 0,
      createdBy: task.createdBy,
      createdAt: new Date(now * 1000),
      scheduledFor: task.scheduledFor,
      payload: task.payload,
      reason: task.reason,
      scheduledMessageId: task.scheduledMessageId,
      originSenderId: task.originSenderId,
      originChatId: task.originChatId,
      originIsGroup: task.originIsGroup,
    };
  }

  updateTask(
    taskId: string,
    updates: {
      description?: string;
      status?: TaskStatus;
      priority?: number;
      result?: string;
      error?: string;
    }
  ): Task | undefined {
    const task = this.getTask(taskId);
    if (!task) return undefined;

    const now = Math.floor(Date.now() / 1000);

    const updateFields: string[] = [];
    const updateValues: (string | number)[] = [];

    if (updates.description !== undefined) {
      updateFields.push("description = ?");
      updateValues.push(updates.description);
    }
    if (updates.status !== undefined) {
      updateFields.push("status = ?");
      updateValues.push(updates.status);

      if (updates.status === "in_progress" && !task.startedAt) {
        updateFields.push("started_at = ?");
        updateValues.push(now);
      }

      if (
        (updates.status === "done" ||
          updates.status === "failed" ||
          updates.status === "cancelled") &&
        !task.completedAt
      ) {
        updateFields.push("completed_at = ?");
        updateValues.push(now);
      }
    }
    if (updates.priority !== undefined) {
      updateFields.push("priority = ?");
      updateValues.push(updates.priority);
    }
    if (updates.result !== undefined) {
      updateFields.push("result = ?");
      updateValues.push(updates.result);
    }
    if (updates.error !== undefined) {
      updateFields.push("error = ?");
      updateValues.push(updates.error);
    }

    if (updateFields.length === 0) return task;

    updateValues.push(taskId);

    this.db
      .prepare(
        `
      UPDATE tasks
      SET ${updateFields.join(", ")}
      WHERE id = ?
    `
      )
      .run(...updateValues);

    return this.getTask(taskId);
  }

  /** Map a tasks row to a Task (single source for the 13-field projection). */
  private rowToTask(row: TaskRow): Task {
    return {
      id: row.id,
      description: row.description,
      status: row.status as TaskStatus,
      priority: row.priority,
      createdBy: row.created_by ?? undefined,
      createdAt: new Date(row.created_at * 1000),
      startedAt: row.started_at ? new Date(row.started_at * 1000) : undefined,
      completedAt: row.completed_at ? new Date(row.completed_at * 1000) : undefined,
      result: row.result ?? undefined,
      error: row.error ?? undefined,
      scheduledFor: row.scheduled_for ? new Date(row.scheduled_for * 1000) : undefined,
      payload: row.payload ?? undefined,
      reason: row.reason ?? undefined,
      scheduledMessageId: row.scheduled_message_id ?? undefined,
      originSenderId: row.origin_sender_id ?? undefined,
      originChatId: row.origin_chat_id ?? undefined,
      originIsGroup: row.origin_is_group === null ? undefined : row.origin_is_group === 1,
    };
  }

  getTask(id: string): Task | undefined {
    const row = this.db.prepare(`SELECT * FROM tasks WHERE id = ?`).get(id) as TaskRow | undefined;
    return row ? this.rowToTask(row) : undefined;
  }

  listTasks(filter?: {
    status?: TaskStatus;
    createdBy?: string;
    excludeRecurringRuns?: boolean;
  }): Task[] {
    let sql = `SELECT * FROM tasks WHERE 1=1`;
    const params: (string | number)[] = [];

    if (filter?.status) {
      sql += ` AND status = ?`;
      params.push(filter.status);
    }

    if (filter?.createdBy) {
      sql += ` AND created_by = ?`;
      params.push(filter.createdBy);
    }

    if (filter?.excludeRecurringRuns) {
      sql += " AND NOT EXISTS (SELECT 1 FROM recurring_task_runs WHERE task_id = tasks.id)";
    }

    sql += ` ORDER BY priority DESC, created_at ASC`;

    const rows = this.db.prepare(sql).all(...params) as TaskRow[];

    return rows.map((row) => this.rowToTask(row));
  }

  recentRuns(senderId: number, chatId: string, id?: string, failedOnly = false) {
    const rows = this.db
      .prepare(
        `SELECT t.*, r.recurring_task_id AS scheduleId
      FROM tasks t LEFT JOIN recurring_task_runs r ON r.task_id = t.id
      WHERE t.origin_sender_id = ? AND t.origin_chat_id = ?
        AND (? IS NULL OR r.recurring_task_id = ? OR t.id = ?)
        AND (? = 0 OR t.status = 'failed')
      ORDER BY COALESCE(t.completed_at, t.started_at, t.created_at) DESC, t.rowid DESC LIMIT 10`
      )
      .all(senderId, chatId, id ?? null, id ?? null, id ?? null, Number(failedOnly)) as Array<
      TaskRow & { scheduleId: string | null }
    >;
    return rows.map((row) => ({ ...this.rowToTask(row), scheduleId: row.scheduleId }));
  }

  retryFailed(id: string, senderId: number, chatId: string) {
    return this.db
      .transaction(() => {
        const [run] = this.recentRuns(senderId, chatId, id, true);
        if (!run || run.id !== id || run.originIsGroup === undefined)
          throw new Error("Choose a failed run ID from your history in this chat.");
        if (/outcome unknown|did not confirm delivery/i.test(run.error ?? ""))
          throw new Error(
            "Delivery or execution is uncertain. Check the original outcome before recreating this task."
          );
        if (!this.canExecute(id)) throw new Error("Parent tasks have not completed.");
        const createdBy = `retry:${id}`;
        if (this.db.prepare("SELECT 1 FROM tasks WHERE created_by = ?").get(createdBy))
          throw new Error("This run was already retried. Check history for the new attempt.");
        const now = Math.floor(Date.now() / 1000);
        if (run.scheduleId) {
          const schedule = this.db
            .prepare(
              `SELECT 1 FROM recurring_tasks s WHERE s.id = ? AND s.status != 'cancelled' AND s.next_run_at > ?
          AND NOT EXISTS (SELECT 1 FROM recurring_task_runs r JOIN tasks t ON t.id = r.task_id
            WHERE r.recurring_task_id = s.id AND (t.status = 'in_progress' OR r.scheduled_for >= ?))`
            )
            .get(run.scheduleId, now, now);
          if (!schedule)
            throw new Error("Schedule cancelled, busy or just executed. Check history.");
        }
        const retry = this.createTask({
          description: run.description,
          priority: run.priority,
          reason: run.reason,
          payload: run.payload,
          originSenderId: senderId,
          originChatId: chatId,
          originIsGroup: run.originIsGroup,
          scheduledFor: new Date(now * 1000),
          createdBy,
          dependsOn: this.getDependencies(id),
        });
        if (!run.scheduleId) return retry;
        this.db
          .prepare("INSERT INTO recurring_task_runs VALUES (?, ?, ?)")
          .run(run.scheduleId, now, retry.id);
        const started = this.startTask(retry.id);
        if (!started) throw new Error("Could not start retry.");
        return started;
      })
      .immediate();
  }

  listWithDependencies(status?: TaskStatus) {
    const tasks = this.listTasks({ status, excludeRecurringRuns: true }).map((task) => ({
      ...task,
      dependencies: [] as string[],
      dependents: [] as string[],
    }));
    const byId = new Map(tasks.map((task) => [task.id, task]));
    const edges = this.db.prepare("SELECT task_id, depends_on_task_id FROM task_dependencies");
    for (const { task_id, depends_on_task_id } of edges.iterate() as Iterable<{
      task_id: string;
      depends_on_task_id: string;
    }>) {
      byId.get(task_id)?.dependencies.push(depends_on_task_id);
      byId.get(depends_on_task_id)?.dependents.push(task_id);
    }
    return tasks;
  }

  getActiveTasks(): Task[] {
    const rows = this.db
      .prepare(
        `
      SELECT * FROM tasks
      WHERE status IN ('pending', 'in_progress')
      ORDER BY priority DESC, created_at ASC
    `
      )
      .all() as TaskRow[];

    return rows.map((row) => this.rowToTask(row));
  }

  deleteTask(taskId: string): boolean {
    const result = this.db.prepare(`DELETE FROM tasks WHERE id = ?`).run(taskId);
    return result.changes > 0;
  }

  completeTask(taskId: string, result?: string): Task | undefined {
    return this.updateTask(taskId, { status: "done", result });
  }

  failTask(taskId: string, error: string): Task | undefined {
    return this.updateTask(taskId, { status: "failed", error });
  }

  failPendingTask(taskId: string, error: string): void {
    this.db
      .prepare(
        "UPDATE tasks SET status = 'failed', error = ?, completed_at = unixepoch() WHERE id = ? AND status = 'pending'"
      )
      .run(error, taskId);
  }

  confirmSchedule(taskId: string, messageId: number): void {
    this.db
      .prepare("UPDATE tasks SET scheduled_message_id = ? WHERE id = ?")
      .run(messageId, taskId);
  }

  startTask(taskId: string): Task | undefined {
    const claimed = this.db
      .prepare(
        `UPDATE tasks SET status = 'in_progress', started_at = ?
      WHERE id = ? AND status = 'pending'
      AND NOT EXISTS (SELECT 1 FROM task_dependencies d LEFT JOIN tasks p ON p.id = d.depends_on_task_id
        WHERE d.task_id = tasks.id AND (p.id IS NULL OR p.status != 'done'))`
      )
      .run(Math.floor(Date.now() / 1000), taskId);
    return claimed.changes === 1 ? this.getTask(taskId) : undefined;
  }

  cancelTask(taskId: string): Task | undefined {
    return this.updateTask(taskId, { status: "cancelled" });
  }

  /**
   * Check if adding a dependency would create a cycle.
   * Uses BFS to traverse the dependency graph.
   */
  private wouldCreateCycle(taskId: string, newParentId: string): boolean {
    if (taskId === newParentId) {
      return true;
    }

    const visited = new Set<string>();
    const queue = [newParentId];

    while (queue.length > 0) {
      // eslint-disable-next-line @typescript-eslint/no-non-null-assertion -- checked length > 0 above
      const current = queue.shift()!;

      if (current === taskId) {
        return true;
      }

      if (visited.has(current)) {
        continue;
      }
      visited.add(current);

      const deps = this.getDependencies(current);
      queue.push(...deps);
    }

    return false;
  }

  addDependency(taskId: string, parentTaskId: string): void {
    if (this.wouldCreateCycle(taskId, parentTaskId)) {
      throw new Error(
        `Cannot add dependency: would create circular dependency (${taskId} → ${parentTaskId})`
      );
    }

    this.db
      .prepare(
        `INSERT OR IGNORE INTO task_dependencies (task_id, depends_on_task_id) VALUES (?, ?)`
      )
      .run(taskId, parentTaskId);
  }

  getDependencies(taskId: string): string[] {
    const rows = this.db
      .prepare(`SELECT depends_on_task_id FROM task_dependencies WHERE task_id = ?`)
      .all(taskId) as Array<{ depends_on_task_id: string }>;

    return rows.map((r) => r.depends_on_task_id);
  }

  getDependents(taskId: string): string[] {
    const rows = this.db
      .prepare(`SELECT task_id FROM task_dependencies WHERE depends_on_task_id = ?`)
      .all(taskId) as Array<{ task_id: string }>;

    return rows.map((r) => r.task_id);
  }

  /**
   * Check if a task can execute (all dependencies are done).
   * Uses a single JOIN query instead of N+1 queries.
   */
  canExecute(taskId: string): boolean {
    const result = this.db
      .prepare(
        `
        SELECT COUNT(*) as pending_count
        FROM task_dependencies td
        LEFT JOIN tasks t ON td.depends_on_task_id = t.id
        WHERE td.task_id = ?
          AND (t.id IS NULL OR t.status != 'done')
      `
      )
      .get(taskId) as { pending_count: number };

    return result.pending_count === 0;
  }

  /**
   * Get all parent task results for a dependent task.
   * Uses a single JOIN query instead of N+1 queries.
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- result is JSON-parsed dynamic data
  getParentResults(taskId: string): Array<{ taskId: string; description: string; result: any }> {
    const rows = this.db
      .prepare(
        `
        SELECT t.id, t.description, t.result
        FROM task_dependencies td
        JOIN tasks t ON td.depends_on_task_id = t.id
        WHERE td.task_id = ?
          AND t.status = 'done'
          AND t.result IS NOT NULL
      `
      )
      .all(taskId) as Array<{ id: string; description: string; result: string }>;

    return rows.map((row) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- JSON.parse returns unknown structure
      let parsedResult: any;
      try {
        parsedResult = JSON.parse(row.result);
      } catch {
        parsedResult = row.result;
      }
      return {
        taskId: row.id,
        description: row.description,
        result: parsedResult,
      };
    });
  }
}

const instances = new WeakMap<Database.Database, TaskStore>();

export function getTaskStore(db: Database.Database): TaskStore {
  let store = instances.get(db);
  if (!store) {
    store = new TaskStore(db);
    instances.set(db, store);
  }
  return store;
}
