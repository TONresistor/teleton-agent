import type { PluginContext, PluginModule } from "../agent/tools/types.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger("App");
const PLUGIN_TIMEOUT_MS = 30_000;

async function runHook(
  name: string,
  hook: "start" | "stop",
  run: () => Promise<void> | void
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      run(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`Plugin "${name}" ${hook}() timed out after 30s`)),
          PLUGIN_TIMEOUT_MS
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function startModule(module: PluginModule, context: PluginContext): Promise<void> {
  if (module.start) await runHook(module.name, "start", () => module.start?.(context));
}

export async function stopModule(module: PluginModule): Promise<void> {
  if (module.stop) await runHook(module.name, "stop", () => module.stop?.());
}

/** Start plugin jobs transactionally, rolling back those already started on failure. */
export async function startPluginModules(
  modules: PluginModule[],
  context: PluginContext
): Promise<void> {
  const started: PluginModule[] = [];
  try {
    for (const module of modules) {
      await startModule(module, context);
      started.push(module);
    }
  } catch (error) {
    log.error({ err: error }, "Module start failed, cleaning up started modules");
    for (const module of started.reverse()) {
      try {
        await stopModule(module);
      } catch (cleanupError: unknown) {
        log.error({ err: cleanupError }, `Module "${module.name}" cleanup failed`);
      }
    }
    throw error;
  }
}

/** Stop every plugin independently so one failure cannot skip the remaining modules. */
export async function stopPluginModules(modules: PluginModule[]): Promise<void> {
  for (const module of modules) {
    try {
      await stopModule(module);
    } catch (error: unknown) {
      log.error({ err: error }, `Module "${module.name}" stop failed`);
    }
  }
}
