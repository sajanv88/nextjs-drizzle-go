import path from "node:path";
import type { DrizzleGoOptions } from "../config/options.ts";
import { formatWarning, type GenerateResult, generate } from "../generate.ts";
import { isPgxAvailable, PGX_MODULE } from "../go/module.ts";
import type { Warning } from "../ir/types.ts";
import { type SchemaWatcher, watchSchema } from "../watch.ts";

/** Phase names from next/constants, inlined so drizzle-go does not import next at run time. */
export const PHASE_DEVELOPMENT_SERVER = "phase-development-server";
export const PHASE_PRODUCTION_BUILD = "phase-production-build";

export interface WithDrizzleGoOptions extends DrizzleGoOptions {
  /** Directory holding drizzle.config.*. Default: `process.cwd()`, where Next.js runs. */
  projectDir?: string;
  /** Regenerate on schema changes during `next dev`. Default true. */
  watch?: boolean;
}

/** The context Next.js passes to a config function. */
export interface NextConfigContext {
  defaultConfig: object;
}

export type NextConfigFunction<C> = (phase: string, context: NextConfigContext) => C | Promise<C>;

/**
 * Wraps a Next.js config so the Go package is generated from the Drizzle schema before Go
 * routes compile. During `next dev` it also regenerates when the schema changes.
 *
 * Next.js may load the config several times and in several processes. Generation runs once
 * per process and directory, and only writes files whose content changed, so that is safe.
 */
export function withDrizzleGo<C extends object>(
  nextConfig: C | NextConfigFunction<C>,
  options: WithDrizzleGoOptions = {},
): (phase: string, context: NextConfigContext) => Promise<C> {
  return async (phase, context) => {
    const resolved =
      typeof nextConfig === "function"
        ? await (nextConfig as NextConfigFunction<C>)(phase, context)
        : nextConfig;
    const config = enableGoRoutes(resolved);
    if (phase === PHASE_DEVELOPMENT_SERVER || phase === PHASE_PRODUCTION_BUILD) {
      await prepare(phase, options);
    }
    return config;
  };
}

/** Sets `experimental.goRoutes: true` unless the config already sets it. */
export function enableGoRoutes<C extends object>(config: C): C {
  const experimental = (config as { experimental?: Record<string, unknown> }).experimental;
  if (experimental?.["goRoutes"] !== undefined) {
    if (experimental["goRoutes"] !== true) {
      warnOnce(
        "goroutes-off",
        "drizzle-go: experimental.goRoutes is off, so route.go files are ignored",
      );
    }
    return config;
  }
  return { ...config, experimental: { ...experimental, goRoutes: true } } as C;
}

interface ProjectState {
  generated?: Promise<void>;
  watcher?: SchemaWatcher;
  pgxChecked?: Promise<void>;
}

const projects = new Map<string, ProjectState>();
const printed = new Set<string>();

async function prepare(phase: string, options: WithDrizzleGoOptions): Promise<void> {
  const { watch, projectDir: dir, ...generateOptions } = options;
  const projectDir = path.resolve(dir ?? process.cwd());
  const state = projects.get(projectDir) ?? {};
  projects.set(projectDir, state);
  const dev = phase === PHASE_DEVELOPMENT_SERVER;

  if (dev && watch !== false) {
    if (state.watcher === undefined) {
      state.watcher = watchSchema({
        ...generateOptions,
        projectDir,
        persistent: false,
        onGenerate: (result) => {
          report(result);
          state.pgxChecked ??= checkPgx(result, false);
        },
        onError: (error) => logError(error),
      });
    }
    await state.watcher.ready;
    await state.pgxChecked;
    return;
  }

  state.generated ??= (async () => {
    try {
      const result = await generate({ ...generateOptions, projectDir });
      report(result);
      await checkPgx(result, !dev);
    } catch (error) {
      if (!dev) throw error;
      logError(error);
    }
  })();
  await state.generated;
}

async function checkPgx(result: GenerateResult, fail: boolean): Promise<void> {
  if (await isPgxAvailable(result.goModule.root)) return;
  const message =
    `drizzle-go: ${PGX_MODULE} is missing from ${result.goModule.goModPath} or from the Go module cache. ` +
    'Next.js builds Go routes without downloading modules: run "drizzle-go init" or "go mod download" first.';
  if (fail) throw new Error(message);
  warnOnce("pgx", message);
}

function report(result: GenerateResult): void {
  for (const warning of result.warnings) warnOnce(warningKey(warning), formatWarning(warning));
  if (result.written.length > 0 || result.deleted.length > 0) {
    const where = path.relative(process.cwd(), result.outDir) || result.outDir;
    process.stdout.write(
      `drizzle-go: updated ${where} (${result.written.length} written, ${result.deleted.length} deleted)\n`,
    );
  }
}

function warningKey(warning: Warning): string {
  return `${warning.code}|${warning.table ?? ""}|${warning.column ?? ""}|${warning.message}`;
}

function warnOnce(key: string, message: string): void {
  if (printed.has(key)) return;
  printed.add(key);
  console.warn(message);
}

function logError(error: unknown): void {
  console.error(error instanceof Error ? error.message : String(error));
}

/** Stops watchers and forgets state. For tests. */
export async function resetDrizzleGo(): Promise<void> {
  const watchers = [...projects.values()].map((state) => state.watcher?.close());
  projects.clear();
  printed.clear();
  await Promise.all(watchers);
}
