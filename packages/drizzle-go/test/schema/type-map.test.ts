import { describe, expect, it } from "vitest";
import type { ColumnKind } from "../../src/ir/types.ts";
import { baseSqlType, kindOfBaseType } from "../../src/schema/type-map.ts";

describe("baseSqlType", () => {
  const cases: Array<[input: string, base: string]> = [
    ["text", "text"],
    ["varchar(40)", "varchar"],
    ["numeric(10, 2)", "numeric"],
    ["timestamp (3)", "timestamp"],
    ["timestamp(3)", "timestamp"],
    ["timestamp (6) with time zone", "timestamp with time zone"],
    ["TIMESTAMP  WITH TIME ZONE", "timestamp with time zone"],
    ["double precision", "double precision"],
    ["interval day to second(6)", "interval day to second"],
    ["text[]", "text"],
  ];
  it.each(cases)("%s → %s", (input, base) => {
    expect(baseSqlType(input)).toBe(base);
  });
});

describe("kindOfBaseType", () => {
  const cases: Array<[base: string, kind: ColumnKind | undefined]> = [
    ["text", "text"],
    ["varchar", "varchar"],
    ["character varying", "varchar"],
    ["char", "char"],
    ["character", "char"],
    ["uuid", "uuid"],
    ["smallint", "smallint"],
    ["int2", "smallint"],
    ["smallserial", "smallserial"],
    ["integer", "integer"],
    ["int4", "integer"],
    ["serial", "serial"],
    ["bigint", "bigint"],
    ["int8", "bigint"],
    ["bigserial", "bigserial"],
    ["real", "real"],
    ["float4", "real"],
    ["double precision", "double"],
    ["float8", "double"],
    ["numeric", "numeric"],
    ["decimal", "numeric"],
    ["boolean", "boolean"],
    ["bool", "boolean"],
    ["timestamp", "timestamp"],
    ["timestamp without time zone", "timestamp"],
    ["timestamp with time zone", "timestamptz"],
    ["timestamptz", "timestamptz"],
    ["date", "date"],
    ["json", "json"],
    ["jsonb", "jsonb"],
    ["bytea", "bytea"],
    ["interval", undefined],
    ["point", undefined],
    ["time", undefined],
    ["inet", undefined],
    ["vector", undefined],
  ];
  it.each(cases)("%s → %s", (base, kind) => {
    expect(kindOfBaseType(base)).toBe(kind);
  });
});
