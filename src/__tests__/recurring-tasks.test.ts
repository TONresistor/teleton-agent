import { Api } from "telegram";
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

const completed = { status: "completed", stopReason: "completed" } as const;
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

  it("triggers only when all parents are ready, including parents completed before creation", async () => {
    const tasks = getTaskStore(db);
    const a = tasks.createTask({ description: "first" });
    const b = tasks.createTask({ description: "second" });
    tasks.completeTask(a.id);
    const sendMessage = vi.fn(async () => ({ id: 123 }));
    const bridge = { getMode: () => "user", getOwnUserId: () => 42n, sendMessage };
    const create = (dependsOn: string[]) =>
      telegramCreateScheduledTaskExecutor({ description: "child", dependsOn }, {
        db,
        bridge,
        senderId: 42,
        chatId: "42",
        isGroup: false,
      } as never);
    expect((await create([a.id, b.id])).success).toBe(true);
    expect(sendMessage).not.toHaveBeenCalled();
    tasks.completeTask(b.id);
    expect((await create([a.id, b.id])).success).toBe(true);
    expect(sendMessage).toHaveBeenCalledExactlyOnceWith({
      chatId: "42",
      text: expect.stringMatching(/^\[TASK:.+\] child$/),
    });
    sendMessage.mockRejectedValueOnce(new Error("offline"));
    expect((await create([a.id])).success).toBe(false);
    expect(tasks.listTasks({ status: "failed" })).toHaveLength(1);
    expect((await create(["missing"])).success).toBe(false);
    expect(tasks.listTasks()).toHaveLength(5);
  });

  it("executes a ready child without a Telegram echo and ignores a later duplicate", async () => {
    const tasks = getTaskStore(db);
    const parent = tasks.createTask({ description: "parent" });
    tasks.completeTask(parent.id);
    const bridge = {
      getMode: () => "user",
      getOwnUserId: () => 42n,
      sendMessage: vi.fn(async () => ({ id: 123 })),
    };
    const processMessage = vi.fn(async () => ({ content: "child result", ...completed }));
    const handler = new ScheduledTaskHandler(
      { getToolRegistry: () => ({}), processMessage } as never,
      bridge as never,
      {} as never
    );
    const result = await telegramCreateScheduledTaskExecutor(
      { description: "child", dependsOn: [parent.id] },
      { db, bridge, senderId: 42, chatId: "42", isGroup: false } as never
    );
    const { taskId } = result.data as { taskId: string };
    await vi.waitFor(() => expect(tasks.getTask(taskId)?.status).toBe("done"));
    await handler.execute({
      id: 123,
      chatId: "42",
      text: `[TASK:${taskId}] child`,
      timestamp: new Date(),
    });
    expect(processMessage).toHaveBeenCalledOnce();
  });

  it("persists confirmed schedule IDs and never leaves rejected sends pending", async () => {
    const invoke = vi
      .fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(new Api.UpdatesTooLong())
      .mockImplementationOnce(
        async (request: Api.messages.SendMessage) =>
          new Api.UpdateShort({
            update: new Api.UpdateMessageID({ id: 77, randomId: request.randomId }),
            date: 1,
          })
      );
    const client = { invoke, getMe: async () => new Api.InputPeerSelf() };
    const bridge = { getMode: () => "user", getClient: () => ({ getClient: () => client }) };
    const schedule = () =>
      telegramCreateScheduledTaskExecutor({ description: "one-off", scheduleInSeconds: 60 }, {
        db,
        bridge,
        senderId: 42,
        chatId: "42",
        isGroup: false,
      } as never);
    expect((await schedule()).success).toBe(false);
    expect((await schedule()).success).toBe(false);
    expect(await schedule()).toMatchObject({ success: true, data: { scheduledMessageId: 77 } });
    const tasks = getTaskStore(db);
    expect(tasks.listTasks({ status: "failed" })).toHaveLength(2);
    expect(tasks.getActiveTasks()).toMatchObject([{ scheduledMessageId: 77 }]);
  });

  it("lists dependency edges in two reads even when the other endpoint is filtered out", async () => {
    const store = getTaskStore(db);
    const parent = store.createTask({ description: "parent" });
    store.completeTask(parent.id);
    const child = store.createTask({ description: "child", dependsOn: [parent.id] });
    const app = createTasksRoutes({ memory: { db } } as never);
    const prepare = vi.spyOn(db, "prepare");
    const rows = await (await app.request("/")).json();
    expect(prepare).toHaveBeenCalledTimes(2);
    prepare.mockRestore();
    expect(rows).toMatchObject({
      data: expect.arrayContaining([
        expect.objectContaining({ id: parent.id, dependents: [child.id] }),
        expect.objectContaining({ id: child.id, dependencies: [parent.id] }),
      ]),
    });
    expect(await (await app.request("/?status=pending")).json()).toMatchObject({
      data: [{ id: child.id, dependencies: [parent.id], dependents: [] }],
    });
  });

  it("runs different chats concurrently, serializes each chat and drains before stopping", async () => {
    const store = getRecurringTaskStore(db);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const chats: string[] = [];
    runner = new RecurringTaskRunner(store, async (task) => {
      chats.push(String(task.originChatId));
      await gate;
      getTaskStore(db).completeTask(task.id);
    });
    runner.start();
    for (const originChatId of ["a", "a", "b", "c", "d", "e"]) {
      store.create({ ...template, originChatId }, interval);
    }
    await vi.advanceTimersByTimeAsync(60_000);
    const active = [...chats];
    const drained = vi.fn();
    const stopping = runner.stopAndDrain().then(drained);
    await Promise.resolve();
    release();
    expect(drained).not.toHaveBeenCalled();
    await stopping;
    expect(active).toHaveLength(4);
    expect(new Set(active).size).toBe(4);
    expect(getTaskStore(db).listTasks({ status: "done" })).toHaveLength(4);
    runner.start();
    await vi.advanceTimersByTimeAsync(1);
    expect(chats.sort()).toEqual(["a", "a", "b", "c", "d", "e"]);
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

  it.each([false, true])(
    "handles failed tools, silent replies and delivery once (recurring: %s)",
    async (recurring) => {
      const tasks = getTaskStore(db);
      const destination = recurring ? template.originChatId : "42";
      const sendMessage = vi.fn(async () => ({ id: 0 }));
      const processMessage = vi
        .fn()
        .mockResolvedValueOnce({ content: "__SILENT__", ...completed })
        .mockResolvedValueOnce({
          content: "delivered",
          ...completed,
          toolCalls: [
            {
              name: "telegram_send_message",
              input: { chatId: destination },
              result: { success: true },
            },
          ],
        })
        .mockResolvedValueOnce({ content: "missing receipt", ...completed });
      const handler = new ScheduledTaskHandler(
        {
          getToolRegistry: () => ({
            getToolCategory: () => "data-bearing",
            execute: async () => ({ success: false, error: "lookup failed" }),
          }),
          processMessage,
        } as never,
        { sendMessage } as never,
        { telegram: { admin_ids: [42], group_policy: "open" } } as never
      );
      const run = async (payload = template.payload) => {
        const task = tasks.createTask({ ...template, payload });
        if (recurring) await handler.executeRecurring(tasks.startTask(task.id)!);
        else
          await handler.execute({
            id: 77,
            chatId: destination,
            text: `[TASK:${task.id}] scheduled`,
            timestamp: new Date(),
          });
        return tasks.getTask(task.id);
      };

      expect(
        await run(JSON.stringify({ type: "tool_call", tool: "lookup", params: {} }))
      ).toMatchObject({
        status: "failed",
        error: "lookup failed",
      });
      expect(processMessage).not.toHaveBeenCalled();
      expect((await run())?.status).toBe("done");
      expect((await run())?.status).toBe("done");
      expect(sendMessage).not.toHaveBeenCalled();
      expect(await run()).toMatchObject({
        status: "failed",
        error: expect.stringContaining("did not confirm delivery"),
      });
      expect(sendMessage).toHaveBeenCalledOnce();
    }
  );

  it("runs twice in the originating group, then stops sending while paused", async () => {
    const store = getRecurringTaskStore(db);
    const config = { telegram: { admin_ids: [42], group_policy: "open" } };
    const sendMessage = vi.fn(async () => ({ id: 1 }));
    const processMessage = vi.fn(async () => ({ content: "Digest with links", ...completed }));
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
    const processMessage = vi.fn(async () => ({ content: "__SILENT__", ...completed }));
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

  it("moves a daily report and skips only the requested weekend in the original timezone", async () => {
    vi.setSystemTime(new Date("2026-12-04T07:00:00Z"));
    const store = getRecurringTaskStore(db);
    const recurrence = { frequency: "daily", time: "09:00", timezone: "Europe/Madrid" } as const;
    const { id: taskId } = store.create(template, recurrence);
    const manage = telegramManageScheduledTasksExecutor;
    const ctx = { db, chatId: template.originChatId, senderId: 42 } as never;
    expect(
      await manage(
        { action: "reschedule", taskId, recurrence: { ...recurrence, time: "10:00" } },
        ctx
      )
    ).toMatchObject({
      success: true,
      data: { task: { id: taskId, nextRunAt: "2026-12-04T09:00:00.000Z" } },
    });
    expect(
      (await manage({ action: "pause", taskId, pauseUntil: "2026-12-07T00:00:00" }, ctx)).success
    ).toBe(false);
    expect(
      (
        await manage(
          {
            action: "pause",
            taskId,
            pauseFrom: "2026-12-05T00:00:00+01:00",
            pauseUntil: "2026-12-07T00:00:00+01:00",
          },
          ctx
        )
      ).success
    ).toBe(true);
    const friday = store.claimDue(seconds("2026-12-04T09:00:00Z"))!;
    getTaskStore(db).completeTask(friday.id);
    expect(store.claimDue(seconds("2026-12-06T09:00:00Z"))).toBeUndefined();
    expect(store.nextDue()).toBe(seconds("2026-12-07T09:00:00Z"));
    expect(store.claimDue(store.nextDue()!)?.description).toBe(template.description);
  });

  it("preserves interval alignment across pauses and supports early resume", async () => {
    const store = getRecurringTaskStore(db);
    const { id: taskId } = store.create(template, interval);
    const ctx = { db, chatId: template.originChatId, senderId: 42 } as never;
    const manage = telegramManageScheduledTasksExecutor;
    await manage({ action: "pause", taskId, pauseUntil: "2026-12-05T08:03:00Z" }, ctx);
    expect(store.nextDue()).toBe(seconds("2026-12-05T08:03:00Z"));
    await manage({ action: "resume", taskId }, ctx);
    expect(store.nextDue()).toBe(seconds("2026-12-05T08:01:00Z"));
    await manage({ action: "pause", taskId }, ctx);
    await manage(
      { action: "reschedule", taskId, recurrence: { ...interval, everySeconds: 300 } },
      ctx
    );
    expect(store.nextDue()).toBeUndefined();
    await manage({ action: "resume", taskId }, ctx);
    expect(store.nextDue()).toBe(seconds("2026-12-05T08:05:00Z"));
  });

  it.each([true, false])(
    "scopes history and retries a failure only once (recurring %s)",
    async (recurring) => {
      const store = getRecurringTaskStore(db);
      const tasks = getTaskStore(db);
      const schedule = recurring ? store.create(template, interval) : undefined;
      const failed = recurring ? store.claimDue(store.nextDue()!)! : tasks.createTask(template);
      tasks.failTask(failed.id, "source unavailable");
      vi.advanceTimersByTime(65_000);
      const next = store.nextDue();
      const bridge = {
        getMode: () => "user",
        getOwnUserId: () => 42n,
        sendMessage: vi.fn(async () => ({ id: 17 })),
      };
      const processMessage = vi.fn(async () => ({ content: "retried", ...completed }));
      new ScheduledTaskHandler(
        { getToolRegistry: () => ({}), processMessage } as never,
        bridge as never,
        { telegram: { admin_ids: [42], group_policy: "open" } } as never
      );
      const ctx = { db, bridge, chatId: template.originChatId, senderId: 42, isGroup: true };
      const manage = telegramManageScheduledTasksExecutor;
      const retry = { action: "retry", taskId: failed.id } as const;
      for (const other of [
        { ...ctx, senderId: 43 },
        { ...ctx, chatId: "another" },
      ]) {
        expect(await manage({ action: "history" }, other as never)).toMatchObject({
          data: { runs: [] },
        });
        expect((await manage(retry, other as never)).success).toBe(false);
        if (schedule)
          expect(
            (
              await manage(
                {
                  action: "reschedule",
                  taskId: schedule.id,
                  recurrence: { ...interval, everySeconds: 300 },
                },
                other as never
              )
            ).success
          ).toBe(false);
      }
      expect(await manage({ action: "history", failedOnly: true }, ctx as never)).toMatchObject({
        data: { runs: [{ runId: failed.id, error: "source unavailable" }] },
      });
      const result = await manage(retry, ctx as never);
      expect(result.success).toBe(true);
      const { runId } = result.data as { runId: string };
      await vi.waitFor(() => expect(tasks.getTask(runId)?.status).toBe("done"));
      expect(tasks.getTask(failed.id)?.status).toBe("failed");
      expect((await manage(retry, ctx as never)).success).toBe(false);
      expect(processMessage).toHaveBeenCalledOnce();
      expect(store.nextDue()).toBe(next);
      if (schedule)
        expect(store.getRuns(schedule.id)?.map((run) => run.status)).toEqual(["done", "failed"]);
      const interrupted = tasks.createTask(template);
      tasks.startTask(interrupted.id);
      tasks.recoverInterruptedTasks();
      expect(
        (await manage({ action: "retry", taskId: interrupted.id }, ctx as never)).success
      ).toBe(false);
    }
  );

  it("rearms a schedule when a manual retry finishes after the next due time", async () => {
    const store = getRecurringTaskStore(db);
    const tasks = getTaskStore(db);
    store.create(template, interval);
    vi.advanceTimersByTime(61_000);
    const failed = store.claimDue(Math.floor(Date.now() / 1000))!;
    tasks.failTask(failed.id, "offline");
    const retry = tasks.retryFailed(failed.id, 42, template.originChatId);
    const scheduled = vi.fn(async () => {});
    runner = new RecurringTaskRunner(store, scheduled);
    runner.start();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(scheduled).not.toHaveBeenCalled();
    const handler = new ScheduledTaskHandler(
      {
        getToolRegistry: () => ({}),
        processMessage: async () => ({ content: "__SILENT__", ...completed }),
      } as never,
      {} as never,
      { telegram: { admin_ids: [42], group_policy: "open" } } as never
    );
    await handler.executeRecurring(retry);
    await vi.advanceTimersByTimeAsync(1);
    expect(scheduled).toHaveBeenCalledOnce();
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
