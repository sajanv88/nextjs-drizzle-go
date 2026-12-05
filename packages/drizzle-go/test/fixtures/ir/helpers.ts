import type { ColumnIR, ColumnKind, TableIR } from "../../../src/ir/types.js";

/** A not-null scalar column; override any field with `extra`. */
export function column(
  key: string,
  name: string,
  kind: ColumnKind,
  sqlType: string,
  extra: Partial<ColumnIR> = {},
): ColumnIR {
  return {
    key,
    name,
    sqlType,
    kind,
    dimensions: 0,
    notNull: true,
    primaryKey: false,
    hasDefault: false,
    ...extra,
  };
}

/** A table in the public schema unless `schema` is given. */
export function table(
  exportName: string,
  name: string,
  columns: ColumnIR[],
  schema?: string,
): TableIR {
  return { exportName, name, schema, columns, sourceFile: "src/db/schema.ts" };
}

export const nullable: Partial<ColumnIR> = { notNull: false };
