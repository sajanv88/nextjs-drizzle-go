import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { emitGo, GENERATED_HEADER } from "../../src/emit/index.js";
import type { ColumnIR, SchemaIR } from "../../src/ir/types.js";
import { column, table } from "../fixtures/ir/helpers.js";
import { fixtures, goldenRoot, isRuntimeFile, runtimeSourceDir } from "./fixtures.js";

const { UPDATE_GOLDEN } = process.env;
const update = UPDATE_GOLDEN === "1";

describe.each(fixtures)("golden: $name", ({ name, ir, options }) => {
  const dir = join(goldenRoot, name);
  const { files } = emitGo(ir, options);
  const compared = files.filter((f) => !isRuntimeFile(f.path));

  if (update) {
    mkdirSync(dir, { recursive: true });
    for (const entry of readdirSync(dir)) {
      if (entry.endsWith(".go")) rmSync(join(dir, entry));
    }
    for (const file of compared) writeFileSync(join(dir, file.path), file.contents);
  }

  it("emits the golden file set", () => {
    const golden = readdirSync(dir)
      .filter((f) => f.endsWith(".go"))
      .sort();
    expect(compared.map((f) => f.path).sort()).toEqual(golden);
  });

  it.each(compared.map((f) => [f.path, f.contents] as const))("%s matches", (path, contents) => {
    expect(contents).toBe(readFileSync(join(dir, path), "utf8"));
  });

  it("starts every file with the header and package clause", () => {
    for (const file of files) {
      expect(file.contents.startsWith(`${GENERATED_HEADER}\n\n`), file.path).toBe(true);
      expect(file.contents).toMatch(
        /^\/\/ Code generated[^\n]*\n\n(?:\/\/ [^\n]*\n)*package dbgen\n/,
      );
      expect(file.contents).not.toContain("\r");
    }
  });

  it("is deterministic and independent of IR order", () => {
    const shuffled: SchemaIR = {
      ...ir,
      tables: [...ir.tables].reverse(),
      enums: [...ir.enums].reverse(),
    };
    expect(emitGo(shuffled, options)).toEqual(emitGo(ir, options));
  });
});

describe("runtime files", () => {
  const { files } = emitGo(fixtures[0]?.ir as SchemaIR, { packageName: "models" });

  it.each([
    ["runtime_builder.go", "builder.go"],
    ["runtime_pool.go", "pool.go"],
    ["runtime_query.go", "query.go"],
  ])("%s is %s with the header and package name", (output, source) => {
    const file = files.find((f) => f.path === output);
    const original = readFileSync(join(runtimeSourceDir, source), "utf8").replace(/\r\n/g, "\n");
    expect(original.startsWith("package dbgen\n")).toBe(true);
    expect(file?.contents).toBe(
      `${GENERATED_HEADER}\n\npackage models\n${original.slice("package dbgen\n".length)}`,
    );
  });

  it("never copies test files", () => {
    expect(files.map((f) => f.path).filter((p) => p.endsWith("_test.go"))).toEqual([]);
  });

  it("uses the package name everywhere", () => {
    for (const file of files) expect(file.contents).toContain("\npackage models\n");
    expect(files.find((f) => f.path === "doc.go")?.contents).toContain("// Package models ");
  });
});

describe("emitGo", () => {
  const ir = (columns: ColumnIR[], extra: Partial<SchemaIR> = {}): SchemaIR => ({
    tables: [table("users", "users", columns)],
    enums: [],
    warnings: [],
    ...extra,
  });
  const id = column("id", "id", "uuid", "uuid");

  it("omits enums.go when there are no enums", () => {
    const paths = emitGo(ir([id])).files.map((f) => f.path);
    expect(paths).toEqual([
      "doc.go",
      "runtime_builder.go",
      "runtime_pool.go",
      "runtime_query.go",
      "users.go",
    ]);
  });

  it("registers the array types of enums used by array columns", () => {
    const mood = { name: "mood", schema: undefined };
    const kind = { name: "Kind", schema: "auth" };
    const enums = [
      { exportName: "mood", ...mood, values: ["a"] },
      { exportName: "kind", ...kind, values: ["b"] },
      { exportName: "unused", name: "unused", schema: undefined, values: ["c"] },
    ];
    const enumsGo = (columns: ColumnIR[]): string | undefined =>
      emitGo(ir([id, ...columns], { enums })).files.find((f) => f.path === "enums.go")?.contents;

    expect(
      enumsGo([
        column("moods", "moods", "enum", "mood", { enum: mood, dimensions: 1 }),
        column("grid", "grid", "enum", "mood", { enum: mood, dimensions: 2 }),
        column("kinds", "kinds", "enum", "auth.Kind", { enum: kind, dimensions: 1 }),
        column("mood", "mood", "enum", "mood", { enum: mood }),
      ]),
    ).toContain('func init() {\n\tregisterEnumArrayTypes("_mood", "auth._Kind")\n}\n');
    expect(enumsGo([column("mood", "mood", "enum", "mood", { enum: mood })])).not.toContain(
      "func init()",
    );
  });

  it("does not repeat the IR's warnings", () => {
    const warning = { code: "js-default-fn", message: "x" } as const;
    expect(emitGo(ir([id], { warnings: [warning] })).warnings).toEqual([]);
  });

  it("warns about fields that clash with or shadow Table[T]", () => {
    const { files, warnings } = emitGo(fixtures[1]?.ir as SchemaIR, fixtures[1]?.options);
    expect(warnings).toEqual([
      expect.objectContaining({ code: "name-collision", table: "quotas", column: "limit" }),
      expect.objectContaining({ code: "name-collision", table: "quotas", column: "table" }),
      expect.objectContaining({ code: "name-collision", table: "quotas", column: "count" }),
    ]);
    expect(warnings[1]?.message).toContain("TableCol");
    expect(warnings[0]?.message).toContain("Quotas.Table.Limit");
    expect(files.find((f) => f.path === "quotas.go")?.contents).toContain(
      "TableCol: NewStringColumn",
    );
  });

  it("qualifies warning table names with the schema", () => {
    const tables = [
      table("things", "things", [column("limit", "limit", "integer", "int4")], "app"),
    ];
    expect(emitGo({ tables, enums: [], warnings: [] }).warnings[0]?.table).toBe("app.things");
  });

  it("throws when two columns map to the same field", () => {
    expect(() =>
      emitGo(
        ir([column("userId", "user_id", "uuid", "uuid"), column("user_id", "uid", "uuid", "uuid")]),
      ),
    ).toThrow(/columns "userId" and "user_id" both map to the Go field UserID/);
  });

  it("throws when the renamed Table field collides", () => {
    expect(() =>
      emitGo(ir([column("table", "t1", "text", "text"), column("tableCol", "t2", "text", "text")])),
    ).toThrow(/both map to the Go field TableCol/);
  });

  it("throws on identifier collisions between tables and enums", () => {
    const schema = ir([id], {
      enums: [{ exportName: "users", name: "users", schema: undefined, values: [] }],
    });
    expect(() => emitGo(schema)).toThrow(/Users: enum type of "users", table variable of "users"/);
  });

  it("throws on identifier collisions with the runtime", () => {
    const schema: SchemaIR = { tables: [table("pool", "pool", [id])], enums: [], warnings: [] };
    expect(() => emitGo(schema)).toThrow(
      /Pool: the runtime \(pool\.go\), table variable of "pool"/,
    );
  });

  it("throws on collisions with unexported runtime identifiers", () => {
    const schema: SchemaIR = {
      tables: [table("sql", "sql", [id])],
      enums: [{ exportName: "x", name: "x", schema: undefined, values: ["Writer"] }],
      warnings: [],
    };
    expect(() => emitGo(schema)).not.toThrow();
    const clash: SchemaIR = {
      tables: [table("group", "group", [id])],
      enums: [],
      warnings: [],
    };
    // lowerCamel("group") + "Table" = "groupTable"; no clash with the runtime's "group".
    expect(() => emitGo(clash)).not.toThrow();
    const enumClash: SchemaIR = {
      tables: [],
      enums: [{ exportName: "condTrue", name: "cond_true", schema: undefined, values: [] }],
      warnings: [],
    };
    expect(() => emitGo(enumClash)).not.toThrow();
  });

  it("throws when a structNames override collides", () => {
    expect(() => emitGo(ir([id]), { structNames: { users: "Column" } })).toThrow(
      /Column: the runtime \(builder\.go\), row struct of "users"/,
    );
  });

  it("throws on an invalid structNames override", () => {
    expect(() => emitGo(ir([id]), { structNames: { users: "user" } })).toThrow(
      /structNames\.users must be an exported Go identifier/,
    );
  });

  it("ignores inherited structNames keys", () => {
    const schema: SchemaIR = {
      tables: [table("constructor", "constructor", [id])],
      enums: [],
      warnings: [],
    };
    expect(emitGo(schema, { structNames: {} }).files.at(-1)?.contents).toContain(
      "type ConstructorRow struct",
    );
  });

  it("throws on a missing enum", () => {
    const role = column("role", "role", "enum", "role", { enum: { name: "role", schema: "auth" } });
    expect(() => emitGo(ir([role]))).toThrow(/enum "auth\.role" is used by a column but is not/);
  });

  it("throws on keys that cannot be json tags", () => {
    for (const key of ['say"hi', "back`tick", "a,b", "back\\slash", ""]) {
      expect(() => emitGo(ir([column(key, "x", "text", "text")])), key).toThrow(
        /cannot be expressed in an encoding\/json tag/,
      );
    }
  });

  it("throws on DB names that cannot be db tags", () => {
    for (const name of ["a,b", "-", ""]) {
      expect(() => emitGo(ir([column("x", name, "text", "text")])), name).toThrow(
        /cannot be expressed in a pgx db tag/,
      );
    }
  });

  it("escapes quotes and backquotes in db tags", () => {
    const users = emitGo(ir([column("x", 'a`b"c', "text", "text")])).files.at(-1)?.contents;
    expect(users).toContain('X string "db:\\"a`b\\\\\\"c\\" json:\\"x\\""');
    const plain = emitGo(ir([column("x", 'a"b', "text", "text")])).files.at(-1)?.contents;
    expect(plain).toContain('X string `db:"a\\"b" json:"x"`');
  });

  it("throws on invalid override types and imports", () => {
    const custom = (goType: string, imp?: string): ColumnIR =>
      column("x", "x", "custom", "inet", {
        override: imp === undefined ? { goType } : { goType, import: imp },
      });
    expect(() => emitGo(ir([custom("chan int")]))).toThrow(/unsupported override Go type/);
    expect(() => emitGo(ir([custom("x\ny")]))).toThrow(/unsupported override Go type/);
    expect(() => emitGo(ir([custom("netip.Addr", 'net"ip')]))).toThrow(/invalid override import/);
    expect(() => emitGo(ir([column("x", "x", "custom", "inet")]))).toThrow(/no type override/);
  });

  it("throws on invalid package names", () => {
    for (const packageName of ["Models", "1db", "func", "db-gen", ""]) {
      expect(() => emitGo(ir([id]), { packageName }), packageName).toThrow(
        /invalid Go package name/,
      );
    }
  });

  it("throws when two tables share a file name", () => {
    const schema: SchemaIR = {
      tables: [table("userSessions", "a", [id]), table("UserSessions", "b", [id])],
      enums: [],
      warnings: [],
    };
    expect(() => emitGo(schema)).toThrow(
      /UserSessions: table variable of "a", table variable of "b"/,
    );
  });

  it("renders nullable pointers and nil-able types", () => {
    const users = emitGo(
      ir([
        column("a", "a", "integer", "int4", { notNull: false }),
        column("b", "b", "jsonb", "jsonb", { notNull: false }),
        column("c", "c", "bytea", "bytea", { notNull: false }),
        column("d", "d", "text", "text", { notNull: false, dimensions: 2 }),
      ]),
    ).files.at(-1)?.contents;
    expect(users).toContain("\tA *int32          `db:");
    expect(users).toContain("\tB json.RawMessage `db:");
    expect(users).toContain("\tC []byte          `db:");
    expect(users).toContain("\tD [][]string      `db:");
    expect(users).toContain("\tD Column[[][]string]\n");
  });
});
