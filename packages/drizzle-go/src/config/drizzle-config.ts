import { existsSync, statSync } from "node:fs";
import path from "node:path";
import { glob, isDynamicPattern } from "tinyglobby";
import { createLoader, importDefault } from "./loader.ts";

/** File names drizzle-kit looks for, in its order of preference. */
export const DRIZZLE_CONFIG_NAMES: readonly string[] = [
  "drizzle.config.ts",
  "drizzle.config.mts",
  "drizzle.config.cts",
  "drizzle.config.js",
  "drizzle.config.mjs",
  "drizzle.config.cjs",
];

const SCHEMA_EXTENSIONS = "{ts,mts,cts,js,mjs,cjs}";

export interface DrizzleConfigInfo {
  /** Absolute path of the loaded drizzle config file. */
  configPath: string;
  /** Absolute, sorted, de-duplicated schema module paths. */
  schemaFiles: string[];
}

/** Finds the drizzle config in `projectDir`, or uses `configPath` (relative to `projectDir`). */
export function findDrizzleConfig(projectDir: string, configPath?: string): string {
  if (configPath !== undefined) {
    const resolved = path.resolve(projectDir, configPath);
    if (!existsSync(resolved)) {
      throw new Error(`drizzle-go: drizzle config not found at ${resolved}`);
    }
    return resolved;
  }
  for (const name of DRIZZLE_CONFIG_NAMES) {
    const candidate = path.join(projectDir, name);
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(
    `drizzle-go: no drizzle config found in ${projectDir} (looked for ${DRIZZLE_CONFIG_NAMES.join(", ")})`,
  );
}

/** Loads drizzle.config.*, checks it targets PostgreSQL and expands its `schema` entries. */
export async function loadDrizzleConfig(
  projectDir: string,
  configPath?: string,
): Promise<DrizzleConfigInfo> {
  const file = findDrizzleConfig(projectDir, configPath);
  const configDir = path.dirname(file);

  let config: unknown;
  try {
    config = await importDefault(createLoader(configDir, true), file);
  } catch (error) {
    throw new Error(`drizzle-go: failed to load ${file}: ${errorMessage(error)}`, { cause: error });
  }

  if (config === null || typeof config !== "object") {
    throw new Error(`drizzle-go: ${file} must export a config object as its default export`);
  }
  const { dialect, schema } = config as { dialect?: unknown; schema?: unknown };
  if (dialect !== "postgresql") {
    throw new Error(
      `drizzle-go: ${file} has dialect ${JSON.stringify(dialect)}; only "postgresql" is supported`,
    );
  }

  const entries = typeof schema === "string" ? [schema] : schema;
  if (
    !Array.isArray(entries) ||
    entries.length === 0 ||
    !entries.every((e) => typeof e === "string")
  ) {
    throw new Error(`drizzle-go: ${file} must set "schema" to a path, a glob or an array of them`);
  }

  const schemaFiles = await expandSchemaEntries(configDir, entries as string[]);
  return { configPath: file, schemaFiles };
}

/**
 * Resolves schema entries the way drizzle-kit does: a file, a directory (every module in it,
 * recursively) or a glob. Paths are relative to the config file's directory.
 */
export async function expandSchemaEntries(baseDir: string, entries: string[]): Promise<string[]> {
  const files = new Set<string>();
  for (const entry of entries) {
    const matches = await expandEntry(baseDir, entry);
    if (matches.length === 0) {
      throw new Error(`drizzle-go: schema entry "${entry}" matched no files in ${baseDir}`);
    }
    for (const match of matches) files.add(path.normalize(match));
  }
  return [...files].sort();
}

async function expandEntry(baseDir: string, entry: string): Promise<string[]> {
  const posixEntry = entry.split(path.sep).join("/");
  if (isDynamicPattern(posixEntry)) {
    return glob(posixEntry, { cwd: baseDir, absolute: true, ignore: ["**/*.d.ts"] });
  }
  const resolved = path.resolve(baseDir, entry);
  if (!existsSync(resolved)) return [];
  if (statSync(resolved).isDirectory()) {
    return glob(`**/*.${SCHEMA_EXTENSIONS}`, {
      cwd: resolved,
      absolute: true,
      ignore: ["**/*.d.ts", "**/node_modules/**"],
    });
  }
  return [resolved];
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
