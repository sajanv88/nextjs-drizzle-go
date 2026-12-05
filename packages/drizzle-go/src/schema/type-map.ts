import type { ColumnKind } from "../ir/types.ts";

/**
 * Base SQL type of a `getSQLType()` result: lower case, parameters removed, spaces collapsed.
 * `numeric(10, 2)` → `numeric`, `timestamp (3) with time zone` → `timestamp with time zone`.
 * This is also the key for `overrides.types`.
 */
export function baseSqlType(sqlType: string): string {
  return sqlType
    .toLowerCase()
    .replace(/\s*\([^)]*\)/g, "")
    .replace(/\[\]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const KINDS: ReadonlyMap<string, ColumnKind> = new Map<string, ColumnKind>([
  ["text", "text"],
  ["varchar", "varchar"],
  ["character varying", "varchar"],
  ["char", "char"],
  ["character", "char"],
  ["uuid", "uuid"],
  ["smallint", "smallint"],
  ["int2", "smallint"],
  ["smallserial", "smallserial"],
  ["serial2", "smallserial"],
  ["integer", "integer"],
  ["int", "integer"],
  ["int4", "integer"],
  ["serial", "serial"],
  ["serial4", "serial"],
  ["bigint", "bigint"],
  ["int8", "bigint"],
  ["bigserial", "bigserial"],
  ["serial8", "bigserial"],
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
]);

/** Maps a base SQL type to its column kind, or undefined when the built-in mapping lacks it. */
export function kindOfBaseType(base: string): ColumnKind | undefined {
  return KINDS.get(base);
}
