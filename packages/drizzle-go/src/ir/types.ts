/**
 * Intermediate representation of a Drizzle PostgreSQL schema.
 *
 * The schema reader (src/schema) produces it from the app's Drizzle modules and
 * the Go emitter (src/emit) consumes it. It is plain, JSON-serialisable data with
 * no reference to drizzle-orm, so emitter tests can build it by hand.
 */

/** Normalised PostgreSQL column type. Arrays are expressed with `ColumnIR.dimensions`. */
export type ColumnKind =
  | "text"
  | "varchar"
  | "char"
  | "uuid"
  | "smallint"
  | "smallserial"
  | "integer"
  | "serial"
  | "bigint"
  | "bigserial"
  | "real"
  | "double"
  | "numeric"
  | "boolean"
  | "timestamp"
  | "timestamptz"
  | "date"
  | "json"
  | "jsonb"
  | "bytea"
  | "enum"
  /** Unsupported type mapped by a user override; see `ColumnIR.override`. */
  | "custom";

/** A Go type chosen by the user for a column or SQL type the mapping does not cover. */
export interface TypeOverride {
  /** Go type expression, e.g. `string`, `netip.Prefix`, `pgtype.Interval`. */
  goType: string;
  /** Import path the type needs, e.g. `net/netip`. Omit for builtin types. */
  import?: string;
}

/** Why a column needs attention: Go will not reproduce a JavaScript-only behaviour. */
export type WarningCode =
  /** `$defaultFn` / `$default`: the default is computed in JavaScript. */
  | "js-default-fn"
  /** `$onUpdate` / `$onUpdateFn`: the value is computed in JavaScript. */
  | "js-on-update"
  /** `$type<T>()`: the TypeScript type is narrower than the Go type. */
  | "js-type"
  /** A generated Go identifier was renamed or shadows a builder method. */
  | "name-collision";

export interface Warning {
  code: WarningCode;
  /** DB table name, schema-qualified (`auth.sessions`) when not in public. */
  table?: string;
  /** DB column name. */
  column?: string;
  message: string;
}

export interface EnumIR {
  /** TS export name, e.g. `userRole`. Falls back to the DB name for enums that are not exported. */
  exportName: string;
  /** DB enum type name, e.g. `user_role`. */
  name: string;
  /** Postgres schema, or undefined for public. */
  schema: string | undefined;
  /** Enum labels in declaration order. */
  values: readonly string[];
}

export interface ColumnIR {
  /** TS property key, e.g. `firstName`. Used for the Go field name and the JSON tag. */
  key: string;
  /** Final DB column name with casing applied, e.g. `first_name`. Used for the db tag and SQL. */
  name: string;
  /** Raw `getSQLType()` of the element type, e.g. `numeric(10, 2)`, `timestamp with time zone`. */
  sqlType: string;
  kind: ColumnKind;
  /** Set when kind is `enum`: identifies the entry in `SchemaIR.enums` by DB name and schema. */
  enum?: { name: string; schema: string | undefined };
  /** Set when kind is `custom`. */
  override?: TypeOverride;
  /** Array dimensions; 0 for a scalar. */
  dimensions: number;
  notNull: boolean;
  primaryKey: boolean;
  hasDefault: boolean;
}

export interface TableIR {
  /** TS export name, e.g. `users`. */
  exportName: string;
  /** DB table name, e.g. `users`. */
  name: string;
  /** Postgres schema, or undefined for public. */
  schema: string | undefined;
  /** Columns in declaration order. */
  columns: ColumnIR[];
  /** Schema file that exports the table, relative to the project directory, with forward slashes. */
  sourceFile: string;
}

export interface SchemaIR {
  /** Tables in the order they were found; the emitter sorts its output. */
  tables: TableIR[];
  /** Every enum that is exported or used by a column, without duplicates. */
  enums: EnumIR[];
  warnings: Warning[];
}
