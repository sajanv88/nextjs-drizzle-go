import { describe, expect, it } from "vitest";
import type { ColumnIR, ColumnKind } from "../../src/ir/types.ts";
import { buildSchemaIR, UnsupportedColumnTypeError } from "../../src/schema/build-ir.ts";
import { drizzleRuntime, fixtureExports, fixtureIR } from "../helpers.ts";

type Expected = [
  key: string,
  sqlType: string,
  kind: ColumnKind,
  dimensions: number,
  notNull: boolean,
];

describe("buildSchemaIR: all-types", () => {
  // Every row of the type mapping, plus nullable and array variants.
  const expected: Expected[] = [
    ["text", "text", "text", 0, true],
    ["varchar", "varchar(40)", "varchar", 0, true],
    ["char", "char(2)", "char", 0, true],
    ["uuid", "uuid", "uuid", 0, true],
    ["smallint", "smallint", "smallint", 0, true],
    ["smallserial", "smallserial", "smallserial", 0, true],
    ["integer", "integer", "integer", 0, true],
    ["serial", "serial", "serial", 0, true],
    ["bigintNumber", "bigint", "bigint", 0, true],
    ["bigintBig", "bigint", "bigint", 0, true],
    ["bigserial", "bigserial", "bigserial", 0, true],
    ["real", "real", "real", 0, true],
    ["double", "double precision", "double", 0, true],
    ["numeric", "numeric(10, 2)", "numeric", 0, true],
    ["numericNumber", "numeric", "numeric", 0, true],
    ["decimal", "numeric", "numeric", 0, true],
    ["boolean", "boolean", "boolean", 0, true],
    ["timestamp", "timestamp", "timestamp", 0, true],
    ["timestampPrecise", "timestamp (3)", "timestamp", 0, true],
    ["timestamptz", "timestamp with time zone", "timestamptz", 0, true],
    ["timestamptzPrecise", "timestamp (6) with time zone", "timestamptz", 0, true],
    ["timestampString", "timestamp", "timestamp", 0, true],
    ["date", "date", "date", 0, true],
    ["dateString", "date", "date", 0, true],
    ["json", "json", "json", 0, true],
    ["jsonb", "jsonb", "jsonb", 0, true],
    ["bytea", "bytea", "bytea", 0, true],
    ["mood", "mood", "enum", 0, true],
    ["nullableText", "text", "text", 0, false],
    ["nullableInteger", "integer", "integer", 0, false],
    ["nullableTimestamptz", "timestamp with time zone", "timestamptz", 0, false],
    ["nullableMood", "mood", "enum", 0, false],
    ["tags", "text", "text", 1, true],
    ["scores", "integer", "integer", 1, false],
    ["moods", "mood", "enum", 1, false],
    ["matrix", "text", "text", 2, false],
  ];

  it("maps every column in declaration order", async () => {
    const ir = await fixtureIR("all-types");
    const table = ir.tables[0];
    expect(table?.columns.map((c) => c.key)).toEqual(expected.map(([key]) => key));
  });

  it.each(expected)("%s: %s → %s", async (key, sqlType, kind, dimensions, notNull) => {
    const ir = await fixtureIR("all-types");
    const column = ir.tables[0]?.columns.find((c) => c.key === key);
    expect(column).toMatchObject({ key, name: key, sqlType, kind, dimensions, notNull });
  });

  it("records keys, defaults and the table", async () => {
    const ir = await fixtureIR("all-types");
    const table = ir.tables[0];
    expect(table).toMatchObject({
      exportName: "allTypes",
      name: "all_types",
      schema: undefined,
      sourceFile: "schemas/all-types.ts",
    });
    expect(table?.columns.find((c) => c.key === "uuid")).toMatchObject({
      primaryKey: true,
      hasDefault: true,
    });
    expect(table?.columns.find((c) => c.key === "serial")).toMatchObject({ hasDefault: true });
  });

  it("links enum columns to one enum entry", async () => {
    const ir = await fixtureIR("all-types");
    expect(ir.enums).toEqual([
      {
        exportName: "mood",
        name: "mood",
        schema: undefined,
        values: ["happy", "sad", "in-between"],
      },
    ]);
    const enumColumns = ir.tables[0]?.columns.filter((c) => c.kind === "enum") ?? [];
    expect(enumColumns.map((c) => c.enum)).toEqual(
      enumColumns.map(() => ({ name: "mood", schema: undefined })),
    );
    expect(ir.warnings).toEqual([]);
  });
});

describe("buildSchemaIR: casing", () => {
  const cases: Array<[table: string, key: string, name: string]> = [
    ["snakeUsers", "userId", "user_id"],
    ["snakeUsers", "firstName", "first_name"],
    ["snakeUsers", "explicitName", "Explicit_Col"],
    ["camelUsers", "user_id", "userId"],
    ["camelUsers", "last_name", "lastName"],
    ["plainUsers", "displayName", "displayName"],
  ];
  it.each(cases)("%s.%s → %s", async (table, key, name) => {
    const ir = await fixtureIR("casing");
    const column = ir.tables
      .find((t) => t.exportName === table)
      ?.columns.find((c) => c.key === key);
    expect(column?.name).toBe(name);
  });

  it("keeps table names as written", async () => {
    const ir = await fixtureIR("casing");
    expect(ir.tables.map((t) => t.name)).toEqual(["camel_users", "plain_users", "snake_users"]);
  });
});

describe("buildSchemaIR: pgSchema", () => {
  it("records the schema on tables and enums", async () => {
    const ir = await fixtureIR("pg-schema");
    expect(ir.tables).toHaveLength(1);
    expect(ir.tables[0]).toMatchObject({
      exportName: "sessions",
      name: "sessions",
      schema: "auth",
    });
    expect(ir.enums).toEqual([
      { exportName: "sessionKind", name: "session_kind", schema: "auth", values: ["web", "api"] },
    ]);
    expect(ir.tables[0]?.columns.find((c) => c.key === "kind")).toMatchObject({
      kind: "enum",
      enum: { name: "session_kind", schema: "auth" },
    });
  });

  it("qualifies column override keys with the schema", async () => {
    const ir = await fixtureIR("pg-schema", {
      columns: { "auth.sessions.note": { goType: "NoteText" } },
    });
    const note = ir.tables[0]?.columns.find((c) => c.key === "note");
    expect(note).toMatchObject({ kind: "custom", override: { goType: "NoteText" } });
  });
});

describe("buildSchemaIR: JavaScript-only behaviour", () => {
  it("warns for $defaultFn and $onUpdate", async () => {
    const ir = await fixtureIR("js-only");
    expect(ir.warnings.map((w) => [w.code, w.table, w.column])).toEqual([
      ["js-default-fn", "accounts", "token"],
      ["js-on-update", "accounts", "updatedAt"],
    ]);
  });
});

describe("buildSchemaIR: unsupported types and overrides", () => {
  it("lists every unsupported column in one error", async () => {
    const error = await fixtureIR("unsupported").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(UnsupportedColumnTypeError);
    expect((error as UnsupportedColumnTypeError).columns).toEqual([
      { column: "places.location", sqlType: "point", file: "schemas/unsupported.ts" },
      { column: "places.stay", sqlType: "interval", file: "schemas/unsupported.ts" },
      { column: "places.ip", sqlType: "inet", file: "schemas/unsupported.ts" },
    ]);
    expect((error as Error).message).toContain('places.location: unsupported SQL type "point"');
  });

  it("accepts column and type overrides", async () => {
    const ir = await fixtureIR("unsupported", {
      types: {
        interval: { goType: "string" },
        inet: { goType: "netip.Addr", import: "net/netip" },
      },
      columns: {
        "places.location": { goType: "pgtype.Point", import: "github.com/jackc/pgx/v5/pgtype" },
      },
    });
    const byKey = new Map(ir.tables[0]?.columns.map((c): [string, ColumnIR] => [c.key, c]));
    expect(byKey.get("location")).toMatchObject({
      kind: "custom",
      override: { goType: "pgtype.Point", import: "github.com/jackc/pgx/v5/pgtype" },
    });
    expect(byKey.get("stay")).toMatchObject({ kind: "custom", override: { goType: "string" } });
    expect(byKey.get("ip")).toMatchObject({
      kind: "custom",
      override: { goType: "netip.Addr", import: "net/netip" },
    });
    expect(byKey.get("id")).toMatchObject({ kind: "integer" });
  });

  it("lets a column override replace a built-in mapping", async () => {
    const ir = await fixtureIR("all-types", {
      columns: { "all_types.numeric": { goType: "float64" } },
    });
    const numeric = ir.tables[0]?.columns.find((c) => c.key === "numeric");
    expect(numeric).toMatchObject({ kind: "custom", override: { goType: "float64" } });
  });

  it("rejects column overrides that match nothing", async () => {
    await expect(
      fixtureIR("all-types", { columns: { "all_types.nope": { goType: "string" } } }),
    ).rejects.toThrow(/match no column: all_types\.nope/);
  });

  it("does not apply type overrides to enum columns", async () => {
    const ir = await fixtureIR("all-types", { types: { mood: { goType: "string" } } });
    expect(ir.tables[0]?.columns.find((c) => c.key === "mood")?.kind).toBe("enum");
  });
});

describe("buildSchemaIR: modules", () => {
  it("de-duplicates tables re-exported from another module", async () => {
    const exports = await fixtureExports("pg-schema");
    const ir = buildSchemaIR(
      [
        { file: "schema/sessions.ts", exports },
        { file: "schema/index.ts", exports: { sessions: exports["sessions"] } },
      ],
      await drizzleRuntime(),
    );
    expect(ir.tables.map((t) => t.sourceFile)).toEqual(["schema/sessions.ts"]);
  });

  it("rejects two tables exported under the same name", async () => {
    const a = await fixtureExports("casing");
    const b = await fixtureExports("pg-schema");
    await expect(async () =>
      buildSchemaIR(
        [
          { file: "a.ts", exports: { users: a["snakeUsers"] } },
          { file: "b.ts", exports: { users: b["sessions"] } },
        ],
        await drizzleRuntime(),
      ),
    ).rejects.toThrow(/two different tables are exported as "users"/);
  });

  it("ignores exports that are not tables or enums", async () => {
    const exports = await fixtureExports("pg-schema");
    const ir = buildSchemaIR(
      [{ file: "x.ts", exports: { ...exports, helper: () => 1, value: 42, nothing: null } }],
      await drizzleRuntime(),
    );
    expect(ir.tables).toHaveLength(1);
  });
});
