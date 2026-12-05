import path from "node:path";
import { type DrizzleGoOptions, loadOptionsFile } from "./config/options.ts";
import { emitGo, writeGenerated } from "./emit/index.ts";
import { findGoModule, type GoModule } from "./go/module.ts";
import type { Warning } from "./ir/types.ts";
import { readProjectSchema } from "./schema/read-project.ts";

export interface GenerateOptions extends DrizzleGoOptions {
  /** Directory holding drizzle.config.* (the Next.js app). Default: `process.cwd()`. */
  projectDir?: string;
  /** Re-evaluate schema modules instead of using the module cache (watch mode). */
  fresh?: boolean;
}

export interface GenerateResult {
  /** Absolute output directory. */
  outDir: string;
  packageName: string;
  goModule: GoModule;
  configPath: string;
  /** Absolute path of drizzle-go.config.*, if one was loaded. */
  optionsPath: string | undefined;
  schemaFiles: string[];
  /** Schema warnings (JS-only behaviour) followed by emitter warnings (name collisions). */
  warnings: Warning[];
  /** Output file names, relative to `outDir`. */
  written: string[];
  unchanged: string[];
  deleted: string[];
}

const GO_IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * Reads the Drizzle schema and writes the Go package into `<go module root>/<outDir>`.
 * Only files whose content changed are written, so it is safe to call repeatedly.
 */
export async function generate(options: GenerateOptions = {}): Promise<GenerateResult> {
  const projectDir = path.resolve(options.projectDir ?? process.cwd());
  const loaded = await loadOptionsFile(projectDir, options.fresh ?? false);
  const merged = mergeOptions(loaded.options, options);

  const goModule = findGoModule(projectDir);
  if (goModule === undefined) {
    throw new Error(
      `drizzle-go: no go.mod found in ${projectDir} or any parent directory. Run "drizzle-go init" first.`,
    );
  }

  const outDir = resolveOutDir(goModule.root, merged.outDir ?? "dbgen");
  const packageName = merged.packageName ?? defaultPackageName(outDir);

  const { ir, configPath, schemaFiles } = await readProjectSchema({
    projectDir,
    ...(merged.drizzleConfig !== undefined && { drizzleConfig: merged.drizzleConfig }),
    ...(merged.overrides !== undefined && { overrides: merged.overrides }),
    fresh: options.fresh ?? false,
  });

  const emitted = emitGo(ir, {
    packageName,
    ...(merged.structNames !== undefined && { structNames: merged.structNames }),
  });
  const result = await writeGenerated(outDir, emitted.files);

  return {
    outDir,
    packageName,
    goModule,
    configPath,
    optionsPath: loaded.path,
    schemaFiles,
    warnings: [...ir.warnings, ...emitted.warnings],
    ...result,
  };
}

/** Options passed in code win over drizzle-go.config.*; override maps are merged key by key. */
export function mergeOptions(
  fromFile: DrizzleGoOptions,
  fromCall: DrizzleGoOptions,
): DrizzleGoOptions {
  const merged: DrizzleGoOptions = { ...fromFile };
  for (const key of ["drizzleConfig", "outDir", "packageName"] as const) {
    const value = fromCall[key];
    if (value !== undefined) merged[key] = value;
  }
  if (fromFile.structNames !== undefined || fromCall.structNames !== undefined) {
    merged.structNames = { ...fromFile.structNames, ...fromCall.structNames };
  }
  const fileOverrides = fromFile.overrides ?? {};
  const callOverrides = fromCall.overrides ?? {};
  if (fromFile.overrides !== undefined || fromCall.overrides !== undefined) {
    merged.overrides = {
      types: { ...fileOverrides.types, ...callOverrides.types },
      columns: { ...fileOverrides.columns, ...callOverrides.columns },
    };
  }
  return merged;
}

/** Resolves `outDir` against the module root and refuses paths outside the module. */
export function resolveOutDir(moduleRoot: string, outDir: string): string {
  const resolved = path.resolve(moduleRoot, outDir);
  const relative = path.relative(moduleRoot, resolved);
  if (relative === "" || relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error(
      `drizzle-go: outDir "${outDir}" must be a directory inside the Go module at ${moduleRoot}, so route.go files can import it`,
    );
  }
  return resolved;
}

function defaultPackageName(outDir: string): string {
  const base = path.basename(outDir);
  return GO_IDENTIFIER.test(base) ? base : "dbgen";
}

/** One line per warning, for terminal output. */
export function formatWarning(warning: Warning): string {
  return `drizzle-go: warning: ${warning.message}`;
}
