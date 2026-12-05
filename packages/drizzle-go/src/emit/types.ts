import type { ColumnIR } from "../ir/types.js";
import { goQuote } from "./gofmt.js";

/** How a column's descriptor is built in Go. */
type DescriptorKind = "string" | "ordered" | "plain";

interface BaseType {
  /** Go type of a non-null scalar value, e.g. `int32`, `time.Time`. */
  goType: string;
  descriptor: DescriptorKind;
  /** Import path the type needs. */
  import?: string;
  /**
   * Whether a nullable scalar becomes a pointer. False for types whose nil
   * value already represents NULL (`json.RawMessage`, `[]byte`, slices, maps,
   * pointers and interfaces).
   */
  pointer: boolean;
}

export interface ColumnGoTypes {
  /** Field type in the row struct, e.g. `*int32`, `[]string`. */
  structType: string;
  /** Field type in the table descriptor, e.g. `OrderedColumn[int32]`. */
  descriptorType: string;
  /** Descriptor constructor call, e.g. `NewOrderedColumn[int32]("age")`. */
  constructor: string;
  /** Import paths needed by both types. */
  imports: string[];
}

/** Resolves an enum reference to its Go type name; throws for unknown enums. */
export type EnumResolver = (ref: { name: string; schema: string | undefined }) => string;

/** Go type expressions accepted for overrides: names, qualified names, slices, maps, pointers, generics. */
const GO_TYPE_EXPR = /^[\p{L}\p{Nd}_.*[\]{}]+(?:, [\p{L}\p{Nd}_.*[\]{}]+)*$/u;
const IMPORT_PATH = /^[\p{L}\p{Nd}_.~+-]+(?:\/[\p{L}\p{Nd}_.~+-]+)*$/u;

function baseType(column: ColumnIR, where: string, resolveEnum: EnumResolver): BaseType {
  const kind = column.kind;
  switch (kind) {
    case "text":
    case "varchar":
    case "char":
    case "uuid":
      return { goType: "string", descriptor: "string", pointer: true };
    case "smallint":
    case "smallserial":
      return { goType: "int16", descriptor: "ordered", pointer: true };
    case "integer":
    case "serial":
      return { goType: "int32", descriptor: "ordered", pointer: true };
    case "bigint":
    case "bigserial":
      return { goType: "int64", descriptor: "ordered", pointer: true };
    case "real":
      return { goType: "float32", descriptor: "ordered", pointer: true };
    case "double":
      return { goType: "float64", descriptor: "ordered", pointer: true };
    case "numeric":
      // Kept as text so no precision is lost.
      return { goType: "string", descriptor: "ordered", pointer: true };
    case "boolean":
      return { goType: "bool", descriptor: "plain", pointer: true };
    case "timestamp":
    case "timestamptz":
    case "date":
      return { goType: "time.Time", descriptor: "ordered", import: "time", pointer: true };
    case "json":
    case "jsonb":
      // A nil json.RawMessage is NULL, so nullable columns are not pointers.
      return {
        goType: "json.RawMessage",
        descriptor: "plain",
        import: "encoding/json",
        pointer: false,
      };
    case "bytea":
      // A nil []byte is NULL, so nullable columns are not pointers.
      return { goType: "[]byte", descriptor: "plain", pointer: false };
    case "enum": {
      if (column.enum === undefined) {
        throw new Error(`drizzle-go: ${where} has kind "enum" but no enum reference`);
      }
      return { goType: resolveEnum(column.enum), descriptor: "plain", pointer: true };
    }
    case "custom": {
      const override = column.override;
      if (override === undefined) {
        throw new Error(`drizzle-go: ${where} has kind "custom" but no type override`);
      }
      const goType = override.goType;
      if (!GO_TYPE_EXPR.test(goType)) {
        throw new Error(
          `drizzle-go: ${where} has an unsupported override Go type ${JSON.stringify(goType)}; use a type name such as "netip.Prefix" or "[]string"`,
        );
      }
      if (override.import !== undefined && !IMPORT_PATH.test(override.import)) {
        throw new Error(
          `drizzle-go: ${where} has an invalid override import path ${JSON.stringify(override.import)}`,
        );
      }
      // Types whose zero value is nil already represent NULL.
      const nilable =
        /^(?:\*|\[\]|map\[)/u.test(goType) ||
        goType === "any" ||
        goType === "interface{}" ||
        goType === "json.RawMessage";
      return {
        goType,
        descriptor: "plain",
        ...(override.import !== undefined ? { import: override.import } : {}),
        pointer: !nilable,
      };
    }
    default: {
      const unknown: never = kind;
      throw new Error(`drizzle-go: ${where} has unknown kind ${JSON.stringify(unknown)}`);
    }
  }
}

/**
 * Go types for a column.
 *
 * - Nullable scalars are pointers (`*int32`) unless their nil value already
 *   means NULL (`json.RawMessage`, `[]byte`, nil-able override types).
 * - Arrays are slices, one `[]` per dimension, and never pointers: a nil
 *   slice is NULL. `bytea[]` becomes `[][]byte`.
 * - Descriptor columns always use the base type: `OrderedColumn[int32]` for
 *   a nullable integer, `Column[[]string]` for a text array.
 */
export function columnGoTypes(
  column: ColumnIR,
  where: string,
  resolveEnum: EnumResolver,
): ColumnGoTypes {
  const base = baseType(column, where, resolveEnum);
  const dims = column.dimensions;
  if (!Number.isInteger(dims) || dims < 0) {
    throw new Error(`drizzle-go: ${where} has invalid array dimensions ${String(dims)}`);
  }
  const imports = base.import !== undefined ? [base.import] : [];
  const name = goQuote(column.name);
  if (dims > 0) {
    const slice = "[]".repeat(dims) + base.goType;
    return {
      structType: slice,
      descriptorType: `Column[${slice}]`,
      constructor: `NewColumn[${slice}](${name})`,
      imports,
    };
  }
  const structType = !column.notNull && base.pointer ? `*${base.goType}` : base.goType;
  switch (base.descriptor) {
    case "string":
      return {
        structType,
        descriptorType: "StringColumn",
        constructor: `NewStringColumn(${name})`,
        imports,
      };
    case "ordered":
      return {
        structType,
        descriptorType: `OrderedColumn[${base.goType}]`,
        constructor: `NewOrderedColumn[${base.goType}](${name})`,
        imports,
      };
    case "plain":
      return {
        structType,
        descriptorType: `Column[${base.goType}]`,
        constructor: `NewColumn[${base.goType}](${name})`,
        imports,
      };
  }
}
