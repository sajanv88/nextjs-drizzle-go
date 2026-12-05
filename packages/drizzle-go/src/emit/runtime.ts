import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** Runtime source files copied into the generated package, by source name. */
export const RUNTIME_FILES: readonly string[] = ["builder.go", "pool.go", "query.go"];

export interface RuntimeFile {
  /** Source file name in go/runtime, e.g. `builder.go`. */
  source: string;
  /** Output file name, e.g. `runtime_builder.go`. */
  output: string;
  /** Source text with LF line endings. */
  contents: string;
}

let cachedDir: string | undefined;

/**
 * Directory holding the Go runtime sources: `go/runtime` in the nearest
 * ancestor directory of this module whose package.json is named
 * `drizzle-go`. Works from `src/` (tests), from the bundled `dist/` and from
 * an installed copy in node_modules.
 */
export function runtimeDir(): string {
  if (cachedDir !== undefined) return cachedDir;
  let dir = dirname(fileURLToPath(import.meta.url));
  for (;;) {
    const pkgPath = join(dir, "package.json");
    if (existsSync(pkgPath)) {
      let name: unknown;
      try {
        name = (JSON.parse(readFileSync(pkgPath, "utf8")) as { name?: unknown }).name;
      } catch {
        name = undefined;
      }
      if (name === "drizzle-go") {
        cachedDir = join(dir, "go", "runtime");
        return cachedDir;
      }
    }
    const parent = dirname(dir);
    if (parent === dir) {
      throw new Error(
        `drizzle-go: cannot find the Go runtime: no package.json named "drizzle-go" above ${fileURLToPath(import.meta.url)}`,
      );
    }
    dir = parent;
  }
}

/** Reads the runtime sources (never `*_test.go`), normalising line endings to LF. */
export function readRuntimeFiles(): RuntimeFile[] {
  const dir = runtimeDir();
  return RUNTIME_FILES.map((source) => {
    const path = join(dir, source);
    let contents: string;
    try {
      contents = readFileSync(path, "utf8");
    } catch (error) {
      throw new Error(`drizzle-go: cannot read the Go runtime file ${path}`, { cause: error });
    }
    return {
      source,
      output: `runtime_${source}`,
      contents: contents.replace(/\r\n/g, "\n"),
    };
  });
}

/**
 * Package-level identifiers declared by Go source text: functions (not
 * methods), types, variables and constants, including grouped declarations.
 * Relies on gofmt layout, which the runtime sources follow.
 */
export function packageIdentifiers(source: string): string[] {
  const names = new Set<string>();
  let group: string | undefined;
  for (const line of source.split("\n")) {
    if (group !== undefined) {
      if (line.startsWith(")")) {
        group = undefined;
        continue;
      }
      // Specs in a group are indented by exactly one tab.
      const spec = /^\t([\p{L}_][\p{L}\p{Nd}_]*(?:\s*,\s*[\p{L}_][\p{L}\p{Nd}_]*)*)/u.exec(line);
      if (spec?.[1] !== undefined && !line.startsWith("\t//")) {
        for (const name of spec[1].split(",")) names.add(name.trim());
      }
      continue;
    }
    const opening = /^(var|const|type) \($/.exec(line);
    if (opening !== null) {
      group = opening[1];
      continue;
    }
    const decl =
      /^(?:func|type) ([\p{L}_][\p{L}\p{Nd}_]*)/u.exec(line) ??
      /^(?:var|const) ([\p{L}_][\p{L}\p{Nd}_]*(?:, [\p{L}_][\p{L}\p{Nd}_]*)*)/u.exec(line);
    if (decl?.[1] !== undefined) {
      for (const name of decl[1].split(",")) names.add(name.trim());
    }
  }
  names.delete("_");
  return [...names].sort();
}
