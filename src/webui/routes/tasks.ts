import { Hono } from "hono";
import type { WebUIServerDeps, APIResponse } from "../types.js";
import { getTaskStore, type TaskStatus } from "../../memory/agent/tasks.js";
import { getRecurringTaskStore } from "../../memory/agent/recurring-tasks.js";
import { apiError } from "../http.js";

const VALID_STATUSES: TaskStatus[] = ["pending", "in_progress", "done", "failed", "cancelled"];
const TERMINAL_STATUSES: TaskStatus[] = ["done", "failed", "cancelled"];

export function createTasksRoutes(deps: WebUIServerDeps) {
  const app = new Hono();

  function store() {
    return getTaskStore(deps.memory.db);
  }

  function recurring() {
    return getRecurringTaskStore(deps.memory.db);
  }

  // List tasks (optional ?status= filter)
  app.get("/", (c) => {
    try {
      const status = c.req.query("status") as TaskStatus | undefined;
      const filter = {
        status: status && VALID_STATUSES.includes(status) ? status : undefined,
        excludeRecurringRuns: true,
      };

      const tasks = store().listTasks(filter);

      // Enrich with dependency info
      const enriched = tasks.map((t) => ({
        ...t,
        createdAt: t.createdAt.toISOString(),
        startedAt: t.startedAt?.toISOString() ?? null,
        completedAt: t.completedAt?.toISOString() ?? null,
        scheduledFor: t.scheduledFor?.toISOString() ?? null,
        dependencies: store().getDependencies(t.id),
        dependents: store().getDependents(t.id),
      }));

      const response: APIResponse = { success: true, data: enriched };
      return c.json(response);
    } catch (error) {
      return apiError(c, error, 500);
    }
  });

  app.get("/recurring", (c) => {
    try {
      return c.json({ success: true, data: recurring().list() });
    } catch (error) {
      return apiError(c, error, 500);
    }
  });

  app.get("/recurring/:id/runs", (c) => {
    try {
      const runs = recurring().getRuns(c.req.param("id"));
      if (!runs) return c.json({ success: false, error: "Recurring task not found" }, 404);
      return c.json({ success: true, data: runs });
    } catch (error) {
      return apiError(c, error, 500);
    }
  });

  app.patch("/recurring/:id", async (c) => {
    try {
      const body = await c.req.json<{ status?: string }>().catch(() => null);
      const status = body?.status;
      if (status !== "active" && status !== "paused" && status !== "cancelled") {
        return c.json({ success: false, error: "Invalid recurring task status" }, 400);
      }
      const task = recurring().setStatus(c.req.param("id"), status);
      if (!task) return c.json({ success: false, error: "Recurring task not found" }, 404);
      if (task.status !== status) {
        return c.json(
          { success: false, error: "Cancelled recurring tasks cannot be resumed" },
          409
        );
      }
      return c.json({ success: true, data: task });
    } catch (error) {
      return apiError(c, error, 500);
    }
  });

  // Get single task
  app.get("/:id", (c) => {
    try {
      const task = store().getTask(c.req.param("id"));
      if (!task) {
        const response: APIResponse = { success: false, error: "Task not found" };
        return c.json(response, 404);
      }

      const enriched = {
        ...task,
        createdAt: task.createdAt.toISOString(),
        startedAt: task.startedAt?.toISOString() ?? null,
        completedAt: task.completedAt?.toISOString() ?? null,
        scheduledFor: task.scheduledFor?.toISOString() ?? null,
        dependencies: store().getDependencies(task.id),
        dependents: store().getDependents(task.id),
      };

      const response: APIResponse = { success: true, data: enriched };
      return c.json(response);
    } catch (error) {
      return apiError(c, error, 500);
    }
  });

  // Delete task
  app.delete("/:id", (c) => {
    try {
      const id = c.req.param("id");
      if (recurring().isActiveRun(id))
        return c.json({ success: false, error: "Recurring execution is in progress" }, 409);
      const deleted = store().deleteTask(id);
      if (!deleted) {
        const response: APIResponse = { success: false, error: "Task not found" };
        return c.json(response, 404);
      }

      const response: APIResponse = { success: true, data: { message: "Task deleted" } };
      return c.json(response);
    } catch (error) {
      return apiError(c, error, 500);
    }
  });

  // Clean tasks by terminal status (bulk delete)
  app.post("/clean", async (c) => {
    try {
      const body = await c.req.json<{ status?: string }>().catch(() => ({ status: undefined }));
      const status = body.status as TaskStatus | undefined;

      if (!status || !TERMINAL_STATUSES.includes(status as TaskStatus)) {
        const response: APIResponse = {
          success: false,
          error: `Invalid status. Must be one of: ${TERMINAL_STATUSES.join(", ")}`,
        };
        return c.json(response, 400);
      }

      const tasks = store().listTasks({ status, excludeRecurringRuns: true });
      let deleted = 0;
      for (const t of tasks) {
        if (store().deleteTask(t.id)) deleted++;
      }

      const response: APIResponse = { success: true, data: { deleted } };
      return c.json(response);
    } catch (error) {
      return apiError(c, error, 500);
    }
  });

  // Backward-compatible alias
  app.post("/clean-done", (c) => {
    try {
      const doneTasks = store().listTasks({ status: "done", excludeRecurringRuns: true });
      let deleted = 0;
      for (const t of doneTasks) {
        if (store().deleteTask(t.id)) deleted++;
      }

      const response: APIResponse = { success: true, data: { deleted } };
      return c.json(response);
    } catch (error) {
      return apiError(c, error, 500);
    }
  });

  // Cancel task
  app.post("/:id/cancel", (c) => {
    try {
      const id = c.req.param("id");
      if (recurring().isActiveRun(id))
        return c.json({ success: false, error: "Recurring execution is in progress" }, 409);
      const updated = store().cancelTask(id);
      if (!updated) {
        const response: APIResponse = { success: false, error: "Task not found" };
        return c.json(response, 404);
      }

      const response: APIResponse = { success: true, data: updated };
      return c.json(response);
    } catch (error) {
      return apiError(c, error, 500);
    }
  });

  return app;
}
