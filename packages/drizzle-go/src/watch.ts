import { type FSWatcher, watch } from "node:fs";
import path from "node:path";
import { loadDrizzleConfig } from "./config/drizzle-config.ts";
import { type GenerateOptions, type GenerateResult, generate } from "./generate.ts";

export interface WatchOptions extends GenerateOptions {
  /** Called after every successful generation, including the first. */
  onGenerate?: (result: GenerateResult) => void;
  /** Called when a generation fails. The previous output stays on disk. */
  onError?: (error: unknown) => void;
  /** Quiet period after the last change before regenerating. Default 150 ms. */
  debounceMs?: number;
  /**
   * Keep the process alive while watching. Default true. withDrizzleGo passes false, because
   * Next.js may load the config in processes that must be able to exit.
   */
  persistent?: boolean;
}

export interface SchemaWatcher {
  /** Settles after the first generation, whether it succeeded or failed. */
  readonly ready: Promise<void>;
  /** Stops watching and waits for a running generation to finish. */
  close(): Promise<void>;
}

const MODULE_FILE = /\.(?:[cm]?ts|[cm]?js)$/;

/**
 * Generates once, then regenerates whenever a schema module, the drizzle config or the
 * drizzle-go config changes. Generations never overlap; changes during a run trigger one more.
 * Directories are watched non-recursively, so the generated Go output never triggers a run.
 */
export function watchSchema(options: WatchOptions = {}): SchemaWatcher {
  const projectDir = path.resolve(options.projectDir ?? process.cwd());
  const debounceMs = options.debounceMs ?? 150;
  const watchers = new Map<string, FSWatcher>();
  let timer: NodeJS.Timeout | undefined;
  let running: Promise<void> | undefined;
  let pending = false;
  let closed = false;

  const schedule = (): void => {
    if (closed) return;
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      void run();
    }, debounceMs);
  };

  const onEvent = (_event: string, filename: string | Buffer | null): void => {
    // Windows sometimes reports no file name; regenerate to be safe.
    if (filename === null || MODULE_FILE.test(filename.toString())) schedule();
  };

  const syncWatchers = async (schemaFiles: readonly string[]): Promise<void> => {
    const dirs = new Set<string>([projectDir, ...schemaFiles.map((file) => path.dirname(file))]);
    for (const [dir, watcher] of watchers) {
      if (!dirs.has(dir)) {
        watcher.close();
        watchers.delete(dir);
      }
    }
    for (const dir of dirs) {
      if (closed || watchers.has(dir)) continue;
      try {
        const watcher = watch(dir, { persistent: options.persistent ?? true }, onEvent);
        watcher.on("error", (error) => options.onError?.(error));
        watchers.set(dir, watcher);
      } catch (error) {
        options.onError?.(error);
      }
    }
  };

  /** Schema files from the last good config read, so a broken module still gets watched. */
  const currentSchemaFiles = async (fallback: readonly string[]): Promise<readonly string[]> => {
    try {
      return (await loadDrizzleConfig(projectDir, options.drizzleConfig)).schemaFiles;
    } catch {
      return fallback;
    }
  };

  let lastSchemaFiles: readonly string[] = [];

  const generateOnce = async (): Promise<void> => {
    try {
      const result = await generate({ ...options, projectDir, fresh: true });
      lastSchemaFiles = result.schemaFiles;
      if (!closed) options.onGenerate?.(result);
    } catch (error) {
      lastSchemaFiles = await currentSchemaFiles(lastSchemaFiles);
      if (!closed) options.onError?.(error);
    }
    await syncWatchers(lastSchemaFiles);
  };

  const run = async (): Promise<void> => {
    if (closed) return;
    if (running !== undefined) {
      pending = true;
      return;
    }
    running = (async () => {
      do {
        pending = false;
        await generateOnce();
      } while (pending && !closed);
    })();
    try {
      await running;
    } finally {
      running = undefined;
    }
  };

  const ready = run();

  return {
    ready,
    async close(): Promise<void> {
      closed = true;
      if (timer !== undefined) clearTimeout(timer);
      for (const watcher of watchers.values()) watcher.close();
      watchers.clear();
      await running;
    },
  };
}
