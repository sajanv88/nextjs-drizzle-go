import type { Jiti } from "jiti";

/**
 * The parts of drizzle-orm that drizzle-go uses, typed structurally. They are loaded from the
 * app's own drizzle-orm install at run time, so drizzle-go never ships or pins its own copy.
 */

export interface DrizzleEnum {
  enumName: string;
  enumValues: readonly string[];
  schema?: string | undefined;
}

export interface DrizzleColumn {
  name: string;
  notNull: boolean;
  primary: boolean;
  hasDefault: boolean;
  columnType: string;
  dimensions?: number;
  defaultFn?: unknown;
  onUpdateFn?: unknown;
  enum?: DrizzleEnum;
  config?: { enum?: DrizzleEnum };
  getSQLType(): string;
}

export interface DrizzleTableConfig {
  name: string;
  schema: string | undefined;
  columns: DrizzleColumn[];
}

export interface DrizzleRuntime {
  isTable(value: unknown): boolean;
  isEnum(value: unknown): value is DrizzleEnum;
  getTableConfig(table: unknown): DrizzleTableConfig;
  /** Column objects keyed by their TS property key. */
  getColumns(table: unknown): Record<string, DrizzleColumn>;
}

interface PgCoreModule {
  PgTable: unknown;
  isPgEnum(value: unknown): boolean;
  getTableConfig(table: unknown): DrizzleTableConfig;
}

interface OrmModule {
  is(value: unknown, type: unknown): boolean;
  /** Added in drizzle-orm 1.x; 0.x only has getTableColumns. */
  getColumns?(table: unknown): Record<string, DrizzleColumn>;
}

/** Loads drizzle-orm through the app's loader and checks it is a 1.x release. */
export async function loadDrizzleRuntime(loader: Jiti): Promise<DrizzleRuntime> {
  let orm: OrmModule;
  let pgCore: PgCoreModule;
  try {
    orm = (await loader.import("drizzle-orm")) as OrmModule;
    pgCore = (await loader.import("drizzle-orm/pg-core")) as PgCoreModule;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(
      `drizzle-go: could not load drizzle-orm from the project (${message}). Install drizzle-orm 1.x.`,
      { cause: error },
    );
  }

  const getColumns = orm.getColumns;
  // drizzle-orm 0.x would load, but it applies column casing at query time instead of on
  // column.name, so the generated DB names would be wrong. getColumns only exists in 1.x.
  if (
    typeof orm.is !== "function" ||
    typeof pgCore.isPgEnum !== "function" ||
    typeof pgCore.getTableConfig !== "function" ||
    typeof getColumns !== "function"
  ) {
    throw new Error(
      "drizzle-go: the installed drizzle-orm is not supported. drizzle-go needs drizzle-orm 1.x (1.0.0-rc.5 or later).",
    );
  }

  return {
    isTable: (value) =>
      value !== null && typeof value === "object" && orm.is(value, pgCore.PgTable),
    isEnum: (value): value is DrizzleEnum => pgCore.isPgEnum(value),
    getTableConfig: (table) => pgCore.getTableConfig(table),
    getColumns: (table) => getColumns(table),
  };
}
