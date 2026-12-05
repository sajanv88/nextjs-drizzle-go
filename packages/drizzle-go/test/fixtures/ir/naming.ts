import type { SchemaIR } from "../../../src/ir/types.js";
import { column, table } from "./helpers.js";

const id = column("id", "id", "uuid", "uuid", { primaryKey: true });

/** Naming edge cases; emit with `namingOptions`. */
export const naming: SchemaIR = {
  enums: [
    {
      exportName: "priority",
      name: "priority",
      schema: undefined,
      // Duplicate constant names, punctuation-only and empty labels, a label
      // that collides with PriorityValues, and one starting with a digit.
      values: ["low", "in-progress", "", "!!", "LOW", "values", "2fa", "high"],
    },
    { exportName: "httpMethod", name: "http_method", schema: undefined, values: ["GET", "POST"] },
    { exportName: "emptyEnum", name: "empty_enum", schema: undefined, values: [] },
  ],
  tables: [
    table("apiKeys", "api_keys", [
      id,
      column("userId", "user_id", "uuid", "uuid"),
      column("apiURL", "api_url", "text", "text"),
      column("httpsEnabled", "https_enabled", "boolean", "boolean"),
      column("ipAddress", "ip_address", "custom", "inet", {
        override: { goType: "netip.Addr", import: "net/netip" },
        notNull: false,
      }),
      column("utf8Name", "utf8_name", "text", "text"),
      column("userIDs", "user_ids", "uuid", "uuid", { dimensions: 1 }),
      column("2faSecret", "2fa_secret", "text", "text", { notNull: false }),
      column("html-body", "html_body", "text", "text"),
      column("größe", "größe", "integer", "integer"),
      column("created_at", "created_at", "timestamp", "timestamp"),
      column("-", "dash", "text", "text"),
      column("quoted", 'we`ird "name"', "text", "text"),
    ]),
    // Singularisation.
    table("categories", "categories", [id]),
    table("addresses", "addresses", [id]),
    table("statuses", "statuses", [id]),
    table("people", "people", [id]),
    table("caches", "caches", [id]),
    table("staffMembers", "staff_members", [id]),
    // Row fallbacks: singular equals plural, or collides with another identifier.
    table("data", "data", [id]),
    table("news", "news", [id]),
    table("orders", "orders", [id]),
    table("user", "user", [id]),
    table("users", "users", [id]),
    // Fields that clash with, or shadow, the embedded Table[T].
    table("quotas", "quotas", [
      id,
      column("limit", "limit", "integer", "integer"),
      column("table", "table", "text", "text"),
      column("count", "count", "bigint", "bigint"),
    ]),
    // File names Go would treat specially, or that the emitter uses.
    table("doc", "doc", [id]),
    table("smokeTest", "smoke_test", [id]),
    table("buildsLinux", "builds_linux", [id]),
    table("runtimePool", "runtime_pool", [id]),
    table("oauth2Tokens", "oauth2_tokens", [id]),
    // Long keys break gofmt's alignment sections in the descriptor literal.
    table("wideRows", "wide_rows", [
      id,
      column("short", "short", "text", "text"),
      column("aVeryLongColumnKeyNameThatExceedsFortyCharactersForSure", "long_one", "text", "text"),
      column("b", "b", "text", "text"),
      column("anotherQuiteLongColumnKeyThatIsAlsoOverFortyBytes", "long_two", "text", "text"),
      column("c", "c", "text", "text"),
      column("mediumSizedKeyName", "medium", "text", "text"),
    ]),
    // A 20-byte key after a 50-byte one: the ratio is exactly gofmt's 0.4
    // threshold, which gofmt decides differently per platform; a blank line
    // keeps the output the same everywhere.
    table("edgeRows", "edge_rows", [
      column("fiftyByteKeyAbcdefghijklmnopqrstuvwxyzAbcdefghijkl", "fifty", "text", "text"),
      column("twentyByteKeyAbcdefg", "twenty", "text", "text"),
      column("x", "x", "text", "text"),
    ]),
    table("nothing", "nothing", []),
  ],
  warnings: [],
};

export const namingOptions: { structNames: Record<string, string> } = {
  structNames: { staffMembers: "Employee" },
};
