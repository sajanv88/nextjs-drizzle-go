import path from "node:path";
import { pathToFileURL } from "node:url";
import { createJiti, type Jiti } from "jiti";

/**
 * Creates a jiti instance that resolves bare imports (drizzle-orm, drizzle-kit) from `fromDir`,
 * so the app's own installs are used, not copies bundled with drizzle-go.
 *
 * `fresh: true` disables the module cache so watch mode sees edited schema files.
 */
export function createLoader(fromDir: string, fresh = false): Jiti {
  const base = pathToFileURL(path.join(fromDir, "__drizzle_go_loader__.ts")).href;
  return createJiti(base, { moduleCache: !fresh, fsCache: false, interopDefault: true });
}

/** Imports a module and returns its namespace object. */
export async function importNamespace(
  loader: Jiti,
  file: string,
): Promise<Record<string, unknown>> {
  const mod: unknown = await loader.import(file);
  if (mod === null || typeof mod !== "object") {
    throw new Error(`drizzle-go: ${file} did not evaluate to a module`);
  }
  return mod as Record<string, unknown>;
}

/** Imports a module and returns its default export (or the namespace when there is none). */
export async function importDefault(loader: Jiti, file: string): Promise<unknown> {
  return loader.import(file, { default: true });
}

/** Converts an absolute path to a project-relative path with forward slashes. */
export function toProjectPath(projectDir: string, file: string): string {
  return path.relative(projectDir, file).split(path.sep).join("/");
}
