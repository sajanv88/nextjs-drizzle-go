import path from "node:path";
import { describe, expect, it } from "vitest";
import { UnsupportedColumnTypeError } from "../../src/schema/build-ir.ts";
import { readProjectSchema } from "../../src/schema/read-project.ts";
import { fixturesDir } from "../helpers.ts";

const projectDir = path.join(fixturesDir, "projects", "basic");
const overrides = { types: { interval: { goType: "string" } } };

describe("readProjectSchema", () => {
  it("reads every schema module in the drizzle config", async () => {
    const { ir, configPath, schemaFiles } = await readProjectSchema({ projectDir, overrides });
    expect(configPath).toBe(path.join(projectDir, "drizzle.config.ts"));
    expect(schemaFiles).toHaveLength(2);
    expect(ir.tables.map((t) => [t.exportName, t.sourceFile])).toEqual([
      ["posts", "src/db/schema/posts.ts"],
      ["users", "src/db/schema/users.ts"],
    ]);
    expect(ir.enums.map((e) => e.exportName)).toEqual(["userRole"]);
  });

  it("applies casing from snakeCase.table", async () => {
    const { ir } = await readProjectSchema({ projectDir, overrides });
    const users = ir.tables.find((t) => t.exportName === "users");
    expect(users?.columns.map((c) => [c.key, c.name])).toEqual([
      ["id", "id"],
      ["email", "email"],
      ["displayName", "display_name"],
      ["role", "role"],
      ["plan", "plan"],
      ["inviteCode", "invite_code"],
      ["createdAt", "created_at"],
    ]);
  });

  it("warns for $defaultFn and $type, pointing at the source line", async () => {
    const { ir } = await readProjectSchema({ projectDir, overrides });
    expect(ir.warnings.map((w) => [w.code, w.table, w.column])).toEqual([
      ["js-default-fn", "users", "invite_code"],
      ["js-type", "users", "plan"],
    ]);
    expect(ir.warnings[1]?.message).toContain("src/db/schema/users.ts:10");
  });

  it("fails on unsupported types without an override", async () => {
    await expect(readProjectSchema({ projectDir })).rejects.toBeInstanceOf(
      UnsupportedColumnTypeError,
    );
  });

  it("is idempotent across fresh reads", async () => {
    const first = await readProjectSchema({ projectDir, overrides, fresh: true });
    const second = await readProjectSchema({ projectDir, overrides, fresh: true });
    expect(second.ir).toEqual(first.ir);
  });
});

describe("typeWarnings via helper spreads", () => {
  it("attributes a helper's $type to every table that spreads it", async () => {
    const { buildSchemaIR } = await import("../../src/schema/build-ir.ts");
    const { scanTypeAnnotations } = await import("../../src/scan/type-scan.ts");
    const { typeWarnings } = await import("../../src/schema/type-warnings.ts");
    const { readFile } = await import("node:fs/promises");
    const { drizzleRuntime, fixtureExports } = await import("../helpers.ts");

    const file = path.join(fixturesDir, "schemas", "js-only.ts");
    const ir = buildSchemaIR(
      [{ file: "js-only.ts", exports: await fixtureExports("js-only") }],
      await drizzleRuntime(),
    );
    const scan = scanTypeAnnotations(file, await readFile(file, "utf8"));
    const warnings = typeWarnings(ir, [scan], () => "js-only.ts");
    expect(warnings.map((w) => [w.table, w.column])).toEqual([
      ["accounts", "createdAt"],
      ["notes", "createdAt"],
      ["accounts", "plan"],
    ]);
  });
});
