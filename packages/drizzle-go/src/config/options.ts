import { existsSync } from "node:fs";
import path from "node:path";
import type { TypeOverride } from "../ir/types.ts";
import { createLoader, importDefault } from "./loader.ts";

/**
 * Go types for columns the built-in mapping does not cover, or to replace a built-in choice.
 * A column override wins over a type override, which wins over the built-in mapping.
 */
export interface TypeOverrides {
  /**
   * Keyed by base SQL type without parameters, lower case: `interval`, `point`, `inet`,
   * `time with time zone`, `numeric`.
   */
  types?: Record<string, TypeOverride>;
  /**
   * Keyed by `table.column` using DB names, or `schema.table.column` for tables outside
   * `public`: `users.location`, `auth.sessions.ip`.
   */
  columns?: Record<string, TypeOverride>;
}

/** drizzle-go options, from `drizzle-go.config.ts` or passed to `withDrizzleGo`. */
export interface DrizzleGoOptions {
  /** Path to drizzle.config.*, relative to the project directory. Found automatically by default. */
  drizzleConfig?: string;
  /** Output directory, relative to the Go module root. Default `dbgen`. */
  outDir?: string;
  /** Go package name. Default: the last element of `outDir` if it is a valid identifier, else `dbgen`. */
  packageName?: string;
  /** Row struct names keyed by table export name, e.g. `{ people: "Person" }`. */
  structNames?: Record<string, string>;
  overrides?: TypeOverrides;
}

/** Identity helper that types a `drizzle-go.config.ts` default export. */
export function defineConfig(options: DrizzleGoOptions): DrizzleGoOptions {
  return options;
}

export const OPTIONS_FILE_NAMES: readonly string[] = [
  "drizzle-go.config.ts",
  "drizzle-go.config.mts",
  "drizzle-go.config.js",
  "drizzle-go.config.mjs",
];

export interface LoadedOptions {
  /** Absolute path of the options file, or undefined when there is none. */
  path: string | undefined;
  options: DrizzleGoOptions;
}

/** Loads the optional drizzle-go.config.* from `projectDir` and validates it. */
export async function loadOptionsFile(projectDir: string, fresh = false): Promise<LoadedOptions> {
  const file = OPTIONS_FILE_NAMES.map((name) => path.join(projectDir, name)).find((candidate) =>
    existsSync(candidate),
  );
  if (file === undefined) return { path: undefined, options: {} };

  let value: unknown;
  try {
    value = await importDefault(createLoader(projectDir, fresh), file);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`drizzle-go: failed to load ${file}: ${message}`, { cause: error });
  }
  return { path: file, options: validateOptions(value, file) };
}

/** Checks the shape of user options and returns them typed. Throws with the offending key. */
export function validateOptions(value: unknown, source: string): DrizzleGoOptions {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`drizzle-go: ${source} must export an options object`);
  }
  const options = value as Record<string, unknown>;
  for (const key of ["drizzleConfig", "outDir", "packageName"] as const) {
    if (options[key] !== undefined && typeof options[key] !== "string") {
      throw new Error(`drizzle-go: ${source}: "${key}" must be a string`);
    }
  }
  if (options["structNames"] !== undefined) {
    assertStringRecord(options["structNames"], `${source}: "structNames"`);
  }
  if (options["overrides"] !== undefined) {
    const overrides = options["overrides"];
    if (overrides === null || typeof overrides !== "object" || Array.isArray(overrides)) {
      throw new Error(`drizzle-go: ${source}: "overrides" must be an object`);
    }
    const { types, columns } = overrides as Record<string, unknown>;
    if (types !== undefined) assertOverrideRecord(types, `${source}: "overrides.types"`);
    if (columns !== undefined) assertOverrideRecord(columns, `${source}: "overrides.columns"`);
  }
  return options as DrizzleGoOptions;
}

function assertStringRecord(value: unknown, label: string): void {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`drizzle-go: ${label} must be an object`);
  }
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry !== "string" || entry === "") {
      throw new Error(`drizzle-go: ${label}.${key} must be a non-empty string`);
    }
  }
}

function assertOverrideRecord(value: unknown, label: string): void {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`drizzle-go: ${label} must be an object`);
  }
  for (const [key, entry] of Object.entries(value)) {
    const override = entry as Partial<Record<string, unknown>> | null;
    if (override === null || typeof override !== "object") {
      throw new Error(`drizzle-go: ${label}["${key}"] must be { goType, import? }`);
    }
    if (typeof override["goType"] !== "string" || override["goType"].trim() === "") {
      throw new Error(`drizzle-go: ${label}["${key}"].goType must be a non-empty string`);
    }
    if (override["import"] !== undefined && typeof override["import"] !== "string") {
      throw new Error(`drizzle-go: ${label}["${key}"].import must be a string`);
    }
  }
}
