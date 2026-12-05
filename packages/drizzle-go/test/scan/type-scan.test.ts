import { describe, expect, it } from "vitest";
import { scanTypeAnnotations } from "../../src/scan/type-scan.ts";

describe("scanTypeAnnotations", () => {
  const cases: Array<{
    name: string;
    source: string;
    annotations: Array<{ line: number; owner: string | undefined; key: string | undefined }>;
    spreads?: Array<{ owner: string; spread: string }>;
  }> = [
    {
      name: "column in a table object",
      source: [
        'export const users = pgTable("users", {',
        '  nick: varchar({ length: 4 }).$type<"a" | "b">().notNull(),',
        "  name: text(),",
        "});",
      ].join("\n"),
      annotations: [{ line: 2, owner: "users", key: "nick" }],
    },
    {
      name: "columns callback and quoted key",
      source: [
        'export const users = pgTable("users", (t) => ({',
        '  "first-name": t.text().$type<Name>(),',
        "}));",
      ].join("\n"),
      annotations: [{ line: 2, owner: "users", key: "first-name" }],
    },
    {
      name: "helper object spread into tables",
      source: [
        "const timestamps = { createdAt: timestamp().$type<Date>() };",
        'export const a = pgTable("a", { ...timestamps });',
        'export const b = snakeCase.table("b", { id: integer(), ...timestamps });',
      ].join("\n"),
      annotations: [{ line: 1, owner: "timestamps", key: "createdAt" }],
      spreads: [
        { owner: "a", spread: "timestamps" },
        { owner: "b", spread: "timestamps" },
      ],
    },
    {
      name: "no $type",
      source: 'export const t = pgTable("t", { id: integer().$default(() => 1) });',
      annotations: [],
    },
    {
      name: "computed member access is not a $type call",
      source: 'export const t = pgTable("t", { id: x["$type"]() });',
      annotations: [],
    },
    {
      name: "top-level call outside any variable",
      source: "register(text().$type<string>());",
      annotations: [{ line: 1, owner: undefined, key: undefined }],
    },
  ];

  it.each(cases)("$name", ({ source, annotations, spreads = [] }) => {
    const result = scanTypeAnnotations("schema.ts", source);
    expect(result.annotations).toEqual(annotations.map((a) => ({ file: "schema.ts", ...a })));
    expect(result.spreads).toEqual(spreads.map((s) => ({ file: "schema.ts", ...s })));
  });

  it("reports parse errors with the file name", () => {
    expect(() => scanTypeAnnotations("broken.ts", "export const = ;")).toThrow(
      /could not parse broken\.ts/,
    );
  });
});
