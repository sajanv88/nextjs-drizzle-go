import type { SchemaIR } from "../../../src/ir/types.js";
import { column, nullable, table } from "./helpers.js";

const userRole = { name: "user_role", schema: undefined };
const netip = { goType: "netip.Prefix", import: "net/netip" };

/** Every column kind, nullable and not null, arrays, enums, overrides and a pgSchema table. */
export const allTypes: SchemaIR = {
  enums: [
    {
      exportName: "authProvider",
      name: "provider",
      schema: "auth",
      values: ["email", "oauth-google", "oauth-github"],
    },
    { exportName: "userRole", name: "user_role", schema: undefined, values: ["admin", "member"] },
  ],
  tables: [
    table("users", "users", [
      column("id", "id", "uuid", "uuid", { primaryKey: true, hasDefault: true }),
      column("email", "email", "text", "text"),
      column("age", "age", "integer", "integer", nullable),
      column("role", "role", "enum", "user_role", { enum: userRole }),
      column("tags", "tags", "text", "text", { dimensions: 1 }),
      column("createdAt", "created_at", "timestamptz", "timestamp with time zone", {
        hasDefault: true,
      }),
    ]),
    table(
      "sessions",
      "sessions",
      [
        column("id", "id", "uuid", "uuid", { primaryKey: true }),
        column("userId", "user_id", "uuid", "uuid"),
        column("token", "token", "text", "text"),
        column("provider", "provider", "enum", "auth.provider", {
          enum: { name: "provider", schema: "auth" },
          notNull: false,
        }),
        column("expiresAt", "expires_at", "timestamptz", "timestamp with time zone"),
      ],
      "auth",
    ),
    table("allTypes", "all_types", [
      column("id", "id", "bigserial", "bigserial", { primaryKey: true, hasDefault: true }),
      column("text", "text", "text", "text"),
      column("textNull", "text_null", "text", "text", nullable),
      column("varchar", "varchar", "varchar", "varchar(255)"),
      column("varcharNull", "varchar_null", "varchar", "varchar(255)", nullable),
      column("char", "char", "char", "char(2)"),
      column("charNull", "char_null", "char", "char(2)", nullable),
      column("uuid", "uuid", "uuid", "uuid"),
      column("uuidNull", "uuid_null", "uuid", "uuid", nullable),
      column("smallint", "smallint", "smallint", "smallint"),
      column("smallintNull", "smallint_null", "smallint", "smallint", nullable),
      column("smallserial", "smallserial", "smallserial", "smallserial", { hasDefault: true }),
      column("integer", "integer", "integer", "integer"),
      column("integerNull", "integer_null", "integer", "integer", nullable),
      column("serial", "serial", "serial", "serial", { hasDefault: true }),
      column("bigint", "bigint", "bigint", "bigint"),
      column("bigintNull", "bigint_null", "bigint", "bigint", nullable),
      column("real", "real", "real", "real"),
      column("realNull", "real_null", "real", "real", nullable),
      column("double", "double", "double", "double precision"),
      column("doubleNull", "double_null", "double", "double precision", nullable),
      column("numeric", "numeric", "numeric", "numeric(10, 2)"),
      column("numericNull", "numeric_null", "numeric", "numeric(10, 2)", nullable),
      column("boolean", "boolean", "boolean", "boolean"),
      column("booleanNull", "boolean_null", "boolean", "boolean", nullable),
      column("timestamp", "timestamp", "timestamp", "timestamp"),
      column("timestampNull", "timestamp_null", "timestamp", "timestamp", nullable),
      column("timestamptz", "timestamptz", "timestamptz", "timestamp with time zone"),
      column(
        "timestamptzNull",
        "timestamptz_null",
        "timestamptz",
        "timestamp with time zone",
        nullable,
      ),
      column("date", "date", "date", "date"),
      column("dateNull", "date_null", "date", "date", nullable),
      column("json", "json", "json", "json"),
      column("jsonNull", "json_null", "json", "json", nullable),
      column("jsonb", "jsonb", "jsonb", "jsonb"),
      column("jsonbNull", "jsonb_null", "jsonb", "jsonb", nullable),
      column("bytea", "bytea", "bytea", "bytea"),
      column("byteaNull", "bytea_null", "bytea", "bytea", nullable),
      column("role", "role", "enum", "user_role", { enum: userRole }),
      column("roleNull", "role_null", "enum", "user_role", { enum: userRole, notNull: false }),
      column("roles", "roles", "enum", "user_role", { enum: userRole, dimensions: 1 }),
      column("tags", "tags", "text", "text", { dimensions: 1, notNull: false }),
      column("matrix", "matrix", "integer", "integer", { dimensions: 2 }),
      column("blobs", "blobs", "bytea", "bytea", { dimensions: 1, notNull: false }),
      column("prefix", "prefix", "custom", "cidr", { override: netip }),
      column("prefixNull", "prefix_null", "custom", "cidr", { override: netip, notNull: false }),
      column("prefixes", "prefixes", "custom", "cidr", { override: netip, dimensions: 1 }),
      column("interval", "interval", "custom", "interval", {
        override: { goType: "pgtype.Interval", import: "github.com/jackc/pgx/v5/pgtype" },
        notNull: false,
      }),
      column("labels", "labels", "custom", "hstore", {
        override: { goType: "map[string]string" },
        notNull: false,
      }),
    ]),
  ],
  warnings: [],
};
