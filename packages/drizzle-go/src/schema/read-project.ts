import { readFile } from "node:fs/promises";
import path from "node:path";
import { loadDrizzleConfig } from "../config/drizzle-config.ts";
import { createLoader, importNamespace, toProjectPath } from "../config/loader.ts";
import type { TypeOverrides } from "../config/options.ts";
import type { SchemaIR } from "../ir/types.ts";
import { scanTypeAnnotations } from "../scan/type-scan.ts";
import { buildSchemaIR, type SchemaModule } from "./build-ir.ts";
import { loadDrizzleRuntime } from "./drizzle-runtime.ts";
import { typeWarnings } from "./type-warnings.ts";

export interface ReadProjectSchemaOptions {
  /** Directory that holds drizzle.config.* (usually the Next.js app). */
  projectDir: string;
  /** drizzle config path relative to `projectDir`; found automatically when omitted. */
  drizzleConfig?: string;
  overrides?: TypeOverrides;
  /** Bypass the module cache, for watch mode. */
  fresh?: boolean;
}

export interface ReadProjectSchemaResult {
  ir: SchemaIR;
  /** Absolute path of the drizzle config that was used. */
  configPath: string;
  /** Absolute schema module paths, sorted. */
  schemaFiles: string[];
}

/** Reads drizzle.config.*, evaluates the schema modules and returns the IR with all warnings. */
export async function readProjectSchema(
  options: ReadProjectSchemaOptions,
): Promise<ReadProjectSchemaResult> {
  const projectDir = path.resolve(options.projectDir);
  const { configPath, schemaFiles } = await loadDrizzleConfig(projectDir, options.drizzleConfig);

  const loader = createLoader(projectDir, options.fresh ?? false);
  const drizzle = await loadDrizzleRuntime(loader);

  const modules: SchemaModule[] = [];
  for (const file of schemaFiles) {
    try {
      modules.push({
        file: toProjectPath(projectDir, file),
        exports: await importNamespace(loader, file),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`drizzle-go: failed to load schema module ${file}: ${message}`, {
        cause: error,
      });
    }
  }

  const ir = buildSchemaIR(modules, drizzle, options.overrides);
  const scans = await Promise.all(
    schemaFiles.map(async (file) => scanTypeAnnotations(file, await readFile(file, "utf8"))),
  );
  ir.warnings.push(...typeWarnings(ir, scans, (file) => toProjectPath(projectDir, file)));

  return { ir, configPath, schemaFiles };
}
