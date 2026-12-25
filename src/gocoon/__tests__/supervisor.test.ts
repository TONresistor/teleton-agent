import { EventEmitter } from "node:events";
import { expect, vi, it, afterEach } from "vitest";
import { spawn } from "node:child_process";
import { GocoonSupervisor } from "../supervisor.js";
vi.mock("child_process", () => ({ spawn: vi.fn(), execFileSync: vi.fn() }));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("cancels a failed readiness probe before scheduling the next restart", async () => {
  vi.useFakeTimers();
  const children: EventEmitter[] = [];
  vi.mocked(spawn).mockImplementation(() => {
    const child = new EventEmitter();
    children.push(child);
    return child as ReturnType<typeof spawn>;
  });
  const fetch = vi
    .fn()
    .mockResolvedValueOnce({ ok: true })
    .mockImplementation(
      (_url, { signal }) =>
        new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)))
    );
  vi.stubGlobal("fetch", fetch);
  const runner = new GocoonSupervisor({
    configPath: "unused",
    healthUrl: "http://example.invalid",
  });
  await runner.start();
  children[0].emit("exit", 1);
  await vi.advanceTimersByTimeAsync(1000);
  children[1].emit("exit", 1);
  await vi.advanceTimersByTimeAsync(1000);
  expect(fetch.mock.calls[1][1].signal.aborted).toBe(true);
  expect(children).toHaveLength(2);
  runner.stop();
  await vi.advanceTimersByTimeAsync(60000);
  expect(children).toHaveLength(2);
});
