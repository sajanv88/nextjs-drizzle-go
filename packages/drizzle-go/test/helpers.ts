import path from "node:path";
import { fileURLToPath } from "node:url";
import { createLoader, importNamespace } from "../src/config/loader.ts";
import type { TypeOverrides } from "../src/config/options.ts";
import type { SchemaIR } from "../src/ir/types.ts";
import { buildSchemaIR } from "../src/schema/build-ir.ts";
import { type DrizzleRuntime, loadDrizzleRuntime } from "../src/schema/drizzle-runtime.ts";

export const packageDir: string = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const fixturesDir: string = path.join(packageDir, "test", "fixtures");

const loader = createLoader(packageDir);
let runtime: Promise<DrizzleRuntime> | undefined;

/** The drizzle-orm runtime installed as a dev dependency of this package. */
export function drizzleRuntime(): Promise<DrizzleRuntime> {
  runtime ??= loadDrizzleRuntime(loader);
  return runtime;
}

/** Evaluates `test/fixtures/schemas/<name>.ts` and builds its IR. */
export async function fixtureIR(name: string, overrides?: TypeOverrides): Promise<SchemaIR> {
  const file = path.join(fixturesDir, "schemas", `${name}.ts`);
  const exports = await importNamespace(loader, file);
  return buildSchemaIR(
    [{ file: `schemas/${name}.ts`, exports }],
    await drizzleRuntime(),
    overrides,
  );
}

/** Evaluates a fixture schema module and returns its exports. */
export async function fixtureExports(name: string): Promise<Record<string, unknown>> {
  return importNamespace(loader, path.join(fixturesDir, "schemas", `${name}.ts`));
}
