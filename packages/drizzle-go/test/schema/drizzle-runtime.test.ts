import type { Jiti } from "jiti";
import { describe, expect, it } from "vitest";
import { loadDrizzleRuntime } from "../../src/schema/drizzle-runtime.ts";

/** A loader that serves fake drizzle-orm modules. */
function fakeLoader(modules: Record<string, unknown>): Jiti {
  return {
    import: async (id: string) => {
      if (!(id in modules)) throw new Error(`Cannot find module '${id}'`);
      return modules[id];
    },
  } as unknown as Jiti;
}

const pgCore = { PgTable: class {}, isPgEnum: () => false, getTableConfig: () => ({}) };

describe("loadDrizzleRuntime", () => {
  it("loads drizzle-orm 1.x", async () => {
    const runtime = await loadDrizzleRuntime(
      fakeLoader({
        "drizzle-orm": { is: () => false, getColumns: () => ({}) },
        "drizzle-orm/pg-core": pgCore,
      }),
    );
    expect(runtime.isTable({})).toBe(false);
  });

  it("rejects drizzle-orm 0.x, which has getTableColumns but not getColumns", async () => {
    await expect(
      loadDrizzleRuntime(
        fakeLoader({
          "drizzle-orm": { is: () => false, getTableColumns: () => ({}) },
          "drizzle-orm/pg-core": pgCore,
        }),
      ),
    ).rejects.toThrow(/needs drizzle-orm 1\.x/);
  });

  it("explains a missing drizzle-orm", async () => {
    await expect(loadDrizzleRuntime(fakeLoader({}))).rejects.toThrow(
      /could not load drizzle-orm from the project .*Install drizzle-orm 1\.x/,
    );
  });
});
