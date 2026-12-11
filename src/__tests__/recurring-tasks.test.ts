import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getRecurringTaskStore } from "../memory/agent/recurring-tasks.js";
import { getTaskStore } from "../memory/agent/tasks.js";
import { nextOccurrence } from "../memory/agent/recurrence.js";
import { ensureSchema, runMigrations, setSchemaVersion } from "../memory/schema.js";
import { ScheduledTaskHandler } from "../scheduled-tasks.js";
import { RecurringTaskRunner } from "../recurring-tasks.js";
import { telegramCreateScheduledTaskExecutor } from "../agent/tools/telegram/tasks/create-scheduled-task.js";
import { telegramManageScheduledTasksExecutor } from "../agent/tools/telegram/tasks/manage-scheduled-tasks.js";
import { registerAllTools } from "../agent/tools/register-all.js";
import { ToolRegistry } from "../agent/tools/registry.js";
import { createTasksRoutes } from "../webui/routes/tasks.js";

const memory = vi.hoisted(() => ({ db: null as Database.Database | null }));
vi.mock("../memory/index.js", () => ({ getDatabase: () => ({ getDb: () => memory.db }) }));

const interval = { frequency: "interval", everySeconds: 60 } as const;
const template = {
  description: "News digest",
  priority: 0,
  originSenderId: 42,
  originChatId: "-100123",
  originIsGroup: true,
  payload: JSON.stringify({ type: "agent_task", instructions: "Read News and summarize it" }),
};
const seconds = (value: string) => Date.parse(value) / 1000;

describe("wall-clock recurrence", () => {
  it("keeps an existing daily hour in Madrid across daylight-saving changes", () => {
    const daily = { frequency: "daily", time: "09:00", timezone: "Europe/Madrid" } as const;
    expect(nextOccurrence(daily, seconds("2026-03-28T08:00:00Z"))).toBe(
      seconds("2026-03-29T07:00:00Z")
    );
    expect(nextOccurrence(daily, seconds("2026-10-24T07:00:00Z"))).toBe(
      seconds("2026-10-25T08:00:00Z")
    );
  });

  it("skips a missing local hour and executes only once during a repeated hour", () => {
    const daily = { frequency: "daily", time: "02:30", timezone: "Europe/Madrid" } as const;
    expect(nextOccurrence(daily, seconds("2026-03-29T00:00:00Z"))).toBe(
      seconds("2026-03-30T00:30:00Z")
    );
    const first = nextOccurrence(daily, seconds("2026-10-25T00:00:00Z"));
    expect(first).toBe(seconds("2026-10-25T00:30:00Z"));
    expect(nextOccurrence(daily, first)).toBe(seconds("2026-10-26T01:30:00Z"));
  });
});

describe("recurring task lifecycle", () => {
  let db: Database.Database;
  let runner: RecurringTaskRunner | undefined;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-05T08:00:00Z"));
    db = new Database(":memory:");
    ensureSchema(db);
    memory.db = db;
  });

  afterEach(async () => {
    await runner?.stopAndDrain();
    runner = undefined;
    db.close();
    memory.db = null;
    vi.useRealTimers();
  });

  it("creates a recurring task without scheduling a Saved Messages trigger", async () => {
    const result = await telegramCreateScheduledTaskExecutor(
      {
        description: template.description,
        payload: template.payload,
        recurrence: interval,
      },
      { db, chatId: template.originChatId, senderId: 42, isGroup: true } as never
    );
    expect(result).toMatchObject({
      success: true,
      data: { recurrence: interval, nextRunAt: "2026-12-05T08:01:00.000Z" },
    });
    expect(getTaskStore(db).listTasks()).toEqual([]);
    expect(getRecurringTaskStore(db).list()).toHaveLength(1);

    const invalid = await telegramCreateScheduledTaskExecutor(
      {
        description: template.description,
        recurrence: interval,
        scheduleInSeconds: 60,
      },
      { db } as never
    );
    expect(invalid.success).toBe(false);
    expect(getRecurringTaskStore(db).list()).toHaveLength(1);
  });

  it("runs twice in the originating group, then stops sending while paused", async () => {
    const store = getRecurringTaskStore(db);
    const config = { telegram: { admin_ids: [42], group_policy: "open" } };
    const sendMessage = vi.fn(async () => ({}));
    const processMessage = vi.fn(async () => ({ content: "Digest with links" }));
    const handler = new ScheduledTaskHandler(
      { getToolRegistry: () => ({}), processMessage } as never,
      { sendMessage } as never,
      config as never
    );
    runner = new RecurringTaskRunner(store, (task) => handler.executeRecurring(task));
    runner.start();
    const schedule = store.create(template, interval);

    await vi.advanceTimersByTimeAsync(60_000);
    await vi.dynamicImportSettled();
    await vi.waitFor(() => expect(store.getRuns(schedule.id)?.[0].status).toBe("done"));
    await vi.advanceTimersByTimeAsync(60_000);
    await vi.waitFor(() => expect(store.getRuns(schedule.id)).toHaveLength(2));
    await vi.waitFor(() => expect(store.getRuns(schedule.id)?.[0].status).toBe("done"));

    expect(processMessage).toHaveBeenCalledTimes(2);
    const calls = processMessage.mock.calls as unknown as Array<
      [{ turnId: string; userMessage: string }]
    >;
    expect(calls[0][0].userMessage).toContain("Read News and summarize it");
    expect(calls[0][0].turnId).not.toBe(calls[1][0].turnId);
    expect(sendMessage.mock.calls).toEqual([
      [{ chatId: "-100123", text: "Digest with links" }],
      [{ chatId: "-100123", text: "Digest with links" }],
    ]);
    expect(store.getRuns(schedule.id)?.map((run) => run.status)).toEqual(["done", "done"]);

    const manageContext = { db, senderId: 42, chatId: template.originChatId } as never;
    expect(
      await telegramManageScheduledTasksExecutor(
        { action: "pause", taskId: schedule.id },
        manageContext
      )
    ).toMatchObject({
      success: true,
      data: { task: { status: "paused" } },
    });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(processMessage).toHaveBeenCalledTimes(2);
    expect(store.list()[0].nextRunAt).toBeNull();

    expect(
      (
        await telegramManageScheduledTasksExecutor(
          { action: "resume", taskId: schedule.id },
          manageContext
        )
      ).success
    ).toBe(true);
    config.telegram.group_policy = "disabled";
    await vi.advanceTimersByTimeAsync(60_000);
    expect(store.getRuns(schedule.id)?.[0]).toMatchObject({
      status: "failed",
      error: expect.stringContaining("originating chat is no longer allowed"),
    });
    config.telegram.group_policy = "open";
    config.telegram.admin_ids = [];
    await vi.advanceTimersByTimeAsync(60_000);
    expect(processMessage).toHaveBeenCalledTimes(2);
    expect(store.getRuns(schedule.id)?.[0]).toMatchObject({
      status: "failed",
      error: expect.stringContaining("authorized"),
    });
  });

  it("rejects action and unknown tool calls before persisting a schedule", async () => {
    const registry = new ToolRegistry("user");
    registerAllTools(registry);
    const context = {
      db,
      chatId: template.originChatId,
      senderId: 42,
      isGroup: true,
      config: { telegram: { admin_ids: [42] } },
    } as never;
    const schedule = (tool: string) =>
      registry.execute(
        {
          type: "toolCall",
          id: "create-test-task",
          name: "telegram_create_scheduled_task",
          arguments: {
            description: "Recurring message",
            recurrence: interval,
            payload: JSON.stringify({ type: "tool_call", tool, params: {} }),
          },
        },
        context
      );

    for (const tool of ["telegram_send_message", "unknown_tool"]) {
      expect(await schedule(tool)).toMatchObject({
        success: false,
        error: expect.stringContaining("read-only"),
      });
    }
    expect(getRecurringTaskStore(db).list()).toHaveLength(0);
    expect(await schedule("telegram_get_news_feed")).toMatchObject({ success: true });
    expect(getRecurringTaskStore(db).list()).toHaveLength(1);
  });

  it("sends fixed reminders directly on every run and fails an unconfirmed delivery", async () => {
    const store = getRecurringTaskStore(db);
    const schedule = store.create(
      { ...template, description: "hello world", payload: undefined },
      interval
    );
    const due = store.nextDue()!;
    const sendMessage = vi
      .fn()
      .mockResolvedValueOnce({ id: 11 })
      .mockResolvedValueOnce({ id: 12 })
      .mockResolvedValueOnce({ id: 0 });
    const processMessage = vi.fn(async () => ({ content: "__SILENT__" }));
    const handler = new ScheduledTaskHandler(
      { processMessage } as never,
      { sendMessage } as never,
      { telegram: { admin_ids: [42], group_policy: "open" } } as never
    );

    for (let n = 0; n < 3; n++) await handler.executeRecurring(store.claimDue(due + 60 * n)!);

    expect(processMessage).not.toHaveBeenCalled();
    expect(sendMessage.mock.calls).toEqual(
      Array.from({ length: 3 }, () => [{ chatId: "-100123", text: "hello world" }])
    );
    expect(store.getRuns(schedule.id)).toMatchObject([
      { status: "failed", error: expect.stringContaining("did not confirm delivery") },
      { status: "done", result: "hello world" },
      { status: "done", result: "hello world" },
    ]);
  });

  it("lists and cancels only the requesting admin's recurring tasks in the current chat", async () => {
    const store = getRecurringTaskStore(db);
    const own = store.create(template, interval);
    const otherOwner = store.create({ ...template, originSenderId: 43 }, interval);
    const otherChat = store.create({ ...template, originChatId: "-100456" }, interval);
    const context = { db, senderId: 42, chatId: template.originChatId } as never;
    const manage = telegramManageScheduledTasksExecutor;

    for (const taskId of [otherOwner.id, otherChat.id]) {
      expect((await manage({ action: "cancel", taskId }, context)).success).toBe(false);
    }
    expect(await manage({ action: "list" }, context)).toMatchObject({
      data: { tasks: [{ id: own.id }] },
    });
    expect(await manage({ action: "cancel", taskId: own.id }, context)).toMatchObject({
      success: true,
      data: { task: { status: "cancelled", nextRunAt: null } },
    });
    expect((await manage({ action: "resume", taskId: own.id }, context)).success).toBe(false);
    expect(await manage({ action: "list" }, context)).toMatchObject({ data: { tasks: [] } });
  });

  it("exposes task management to admins in DMs and groups", () => {
    const registry = new ToolRegistry("user");
    registerAllTools(registry);
    const name = "telegram_manage_scheduled_tasks";
    for (const isGroup of [false, true]) {
      expect(
        registry.getForContext(isGroup, null, "123", true, 42).some((tool) => tool.name === name)
      ).toBe(true);
      expect(
        registry.getForContext(isGroup, null, "123", false, 43).some((tool) => tool.name === name)
      ).toBe(false);
    }
  });

  it("claims once, skips missed runs on restart, and retains the interrupted outcome", () => {
    const store = getRecurringTaskStore(db);
    const now = Math.floor(Date.now() / 1000);
    const schedule = store.create(template, interval, now);
    expect(store.claimDue(now + 60)?.status).toBe("in_progress");
    expect(store.claimDue(now + 60)).toBeUndefined();
    expect(store.claimDue(now + 120)).toBeUndefined();
    expect(getTaskStore(db).recoverInterruptedTasks()).toBe(1);

    store.skipMissed(now + 185);
    expect(store.nextDue()).toBe(now + 240);
    expect(store.getRuns(schedule.id)).toMatchObject([
      { status: "failed", error: expect.stringContaining("outcome unknown") },
    ]);
  });

  it("exposes recurring controls through the Tasks API and preserves legacy rows on migration", async () => {
    const old = getTaskStore(db).createTask({ description: "One-off" });
    db.exec("DROP TABLE recurring_task_runs; DROP TABLE recurring_tasks");
    setSchemaVersion(db, "1.26.0");
    runMigrations(db);
    const schedule = getRecurringTaskStore(db).create(template, interval);
    const app = createTasksRoutes({ memory: { db } } as never);

    const tasks = await app.request("/");
    expect(await tasks.json()).toMatchObject({ data: [{ id: old.id }] });
    const list = await app.request("/recurring");
    expect(await list.json()).toMatchObject({ data: [{ id: schedule.id, status: "active" }] });
    const setStatus = (status: string) =>
      app.request(`/recurring/${schedule.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status }),
      });
    expect(await (await setStatus("paused")).json()).toMatchObject({
      data: { status: "paused", nextRunAt: null },
    });
    expect((await setStatus("active")).status).toBe(200);
    expect((await setStatus("cancelled")).status).toBe(200);
    expect((await setStatus("active")).status).toBe(409);
    expect(await (await app.request(`/recurring/${schedule.id}/runs`)).json()).toMatchObject({
      data: [],
    });
  });
});
