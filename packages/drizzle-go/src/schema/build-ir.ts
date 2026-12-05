import type { TypeOverrides } from "../config/options.ts";
import type { ColumnIR, EnumIR, SchemaIR, TableIR, TypeOverride, Warning } from "../ir/types.ts";
import type { DrizzleColumn, DrizzleEnum, DrizzleRuntime } from "./drizzle-runtime.ts";
import { baseSqlType, kindOfBaseType } from "./type-map.ts";

/** A schema module after evaluation. */
export interface SchemaModule {
  /** Project-relative path with forward slashes. */
  file: string;
  exports: Record<string, unknown>;
}

export interface UnsupportedColumn {
  /** `table.column` or `schema.table.column`, DB names. */
  column: string;
  sqlType: string;
  file: string;
}

/** Thrown when columns have SQL types the mapping lacks and no override covers them. */
export class UnsupportedColumnTypeError extends Error {
  readonly columns: readonly UnsupportedColumn[];

  constructor(columns: readonly UnsupportedColumn[]) {
    const lines = columns.map(
      (c) => `  ${c.column}: unsupported SQL type "${c.sqlType}" (${c.file})`,
    );
    super(
      [
        "drizzle-go: these columns have no Go mapping. Add an override with a Go type pgx can scan, e.g.",
        '  overrides: { types: { interval: { goType: "pgtype.Interval", import: "github.com/jackc/pgx/v5/pgtype" } } }',
        '  or per column: overrides: { columns: { "<table>.<column>": { ... } } }',
        ...lines,
      ].join("\n"),
    );
    this.name = "UnsupportedColumnTypeError";
    this.columns = columns;
  }
}

const ENUM_COLUMN_TYPES = new Set(["PgEnumColumn", "PgEnumObjectColumn"]);

/** Builds the IR from evaluated schema modules. Modules are processed in the given order. */
export function buildSchemaIR(
  modules: readonly SchemaModule[],
  drizzle: DrizzleRuntime,
  overrides: TypeOverrides = {},
): SchemaIR {
  const warnings: Warning[] = [];
  const tables: TableIR[] = [];
  const enums = new Map<string, EnumIR>();
  const seenTables = new Map<unknown, TableIR>();
  const tablesByExport = new Map<string, TableIR>();
  const tablesByName = new Map<string, TableIR>();
  const unsupported: UnsupportedColumn[] = [];
  const usedColumnOverrides = new Set<string>();

  const addEnum = (value: DrizzleEnum, exportName: string | undefined): void => {
    const key = enumKey(value.enumName, value.schema);
    const existing = enums.get(key);
    if (existing !== undefined) {
      // An exported name beats the DB-name fallback used for enums seen only through a column.
      if (exportName !== undefined && existing.exportName === existing.name) {
        existing.exportName = exportName;
      }
      return;
    }
    enums.set(key, {
      exportName: exportName ?? value.enumName,
      name: value.enumName,
      schema: value.schema,
      values: [...value.enumValues],
    });
  };

  for (const mod of modules) {
    for (const [exportName, value] of Object.entries(mod.exports)) {
      if (drizzle.isEnum(value)) {
        addEnum(value, exportName);
        continue;
      }
      if (!drizzle.isTable(value)) continue;
      if (seenTables.has(value)) continue; // re-exported from an index module

      const config = drizzle.getTableConfig(value);
      const qualified = qualifiedName(config.schema, config.name);
      const clash = tablesByExport.get(exportName);
      if (clash !== undefined) {
        throw new Error(
          `drizzle-go: two different tables are exported as "${exportName}" (${clash.sourceFile} and ${mod.file})`,
        );
      }
      const sameName = tablesByName.get(qualified);
      if (sameName !== undefined) {
        throw new Error(
          `drizzle-go: table "${qualified}" is defined twice (exports "${sameName.exportName}" and "${exportName}")`,
        );
      }

      const keyByColumn = new Map<DrizzleColumn, string>();
      for (const [key, column] of Object.entries(drizzle.getColumns(value))) {
        keyByColumn.set(column, key);
      }

      const columns: ColumnIR[] = [];
      for (const column of config.columns) {
        const key = keyByColumn.get(column) ?? column.name;
        const columnId = `${qualified}.${column.name}`;
        const sqlType = column.getSQLType();
        const enumValue = column.enum ?? column.config?.enum;
        const isEnum = ENUM_COLUMN_TYPES.has(column.columnType) && enumValue !== undefined;

        const columnOverride = overrides.columns?.[columnId];
        if (columnOverride !== undefined) usedColumnOverrides.add(columnId);
        const base = baseSqlType(sqlType);
        const override: TypeOverride | undefined =
          columnOverride ?? (isEnum ? undefined : overrides.types?.[base]);

        const ir: ColumnIR = {
          key,
          name: column.name,
          sqlType,
          kind: "custom",
          dimensions: column.dimensions ?? 0,
          notNull: column.notNull,
          primaryKey: column.primary,
          hasDefault: column.hasDefault,
        };

        if (override !== undefined) {
          ir.override = { ...override };
        } else if (isEnum && enumValue !== undefined) {
          addEnum(enumValue, undefined);
          ir.kind = "enum";
          ir.enum = { name: enumValue.enumName, schema: enumValue.schema };
        } else {
          const kind = kindOfBaseType(base);
          if (kind === undefined) {
            unsupported.push({ column: columnId, sqlType, file: mod.file });
          } else {
            ir.kind = kind;
          }
        }

        if (typeof column.defaultFn === "function") {
          warnings.push({
            code: "js-default-fn",
            table: qualified,
            column: column.name,
            message: `${columnId}: $defaultFn runs in JavaScript only. Rows written outside Drizzle won't get this default.`,
          });
        }
        if (typeof column.onUpdateFn === "function") {
          warnings.push({
            code: "js-on-update",
            table: qualified,
            column: column.name,
            message: `${columnId}: $onUpdate runs in JavaScript only. Rows updated outside Drizzle won't get this value.`,
          });
        }
        columns.push(ir);
      }

      const table: TableIR = {
        exportName,
        name: config.name,
        schema: config.schema,
        columns,
        sourceFile: mod.file,
      };
      seenTables.set(value, table);
      tablesByExport.set(exportName, table);
      tablesByName.set(qualified, table);
      tables.push(table);
    }
  }

  if (unsupported.length > 0) throw new UnsupportedColumnTypeError(unsupported);

  const unusedOverrides = Object.keys(overrides.columns ?? {}).filter(
    (key) => !usedColumnOverrides.has(key),
  );
  if (unusedOverrides.length > 0) {
    throw new Error(
      `drizzle-go: overrides.columns has keys that match no column: ${unusedOverrides.join(", ")}. ` +
        "Use DB names: <table>.<column>, or <schema>.<table>.<column> outside public.",
    );
  }

  return { tables, enums: [...enums.values()], warnings };
}

/** `table` for public tables, `schema.table` otherwise. */
export function qualifiedName(schema: string | undefined, name: string): string {
  return schema === undefined || schema === "public" ? name : `${schema}.${name}`;
}

function enumKey(name: string, schema: string | undefined): string {
  return `${schema ?? ""}\u0000${name}`;
}
