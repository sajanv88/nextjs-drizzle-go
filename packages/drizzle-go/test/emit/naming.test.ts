import { describe, expect, it } from "vitest";
import {
  compositeElementBreaks,
  goQuote,
  goStringLiteral,
  tabwrite,
} from "../../src/emit/gofmt.js";
import {
  lowerCamelCase,
  pascalCase,
  pascalSuffix,
  singularize,
  snakeCase,
  splitWords,
  tableFileName,
} from "../../src/emit/naming.js";
import { packageIdentifiers, readRuntimeFiles } from "../../src/emit/runtime.js";

describe("splitWords", () => {
  it.each([
    ["userId", ["user", "Id"]],
    ["created_at", ["created", "at"]],
    ["html-body", ["html", "body"]],
    ["APIKey", ["API", "Key"]],
    ["apiURL", ["api", "URL"]],
    ["userIDs", ["user", "IDs"]],
    ["HTTPServer", ["HTTP", "Server"]],
    ["oauth2Token", ["oauth", "2", "Token"]],
    ["SCREAMING_CASE", ["SCREAMING", "CASE"]],
    ["  a..b  ", ["a", "b"]],
    ["größe", ["größe"]],
    ["", []],
  ])("%s", (input, words) => {
    expect(splitWords(input)).toEqual(words);
  });
});

describe("pascalCase", () => {
  it.each([
    ["userId", "UserID"],
    ["apiURL", "APIURL"],
    ["created_at", "CreatedAt"],
    ["id", "ID"],
    ["uuid", "UUID"],
    ["jsonData", "JSONData"],
    ["httpsEnabled", "HTTPSEnabled"],
    ["userIds", "UserIDs"],
    ["userIDs", "UserIDs"],
    ["utf8Name", "UTF8Name"],
    ["dbUrl", "DBURL"],
    ["createdAtUtc", "CreatedAtUTC"],
    ["ADMIN", "Admin"],
    ["in-progress", "InProgress"],
    ["2fa", "X2Fa"],
    ["名前", "X名前"],
    ["éclair", "Éclair"],
    ["$", "X"],
    ["users", "Users"],
  ])("%s -> %s", (input, output) => {
    expect(pascalCase(input)).toBe(output);
  });

  it("returns an empty suffix for punctuation", () => {
    expect(pascalSuffix("!!")).toBe("");
    expect(pascalSuffix("in-progress")).toBe("InProgress");
  });
});

describe("lowerCamelCase", () => {
  it.each([
    ["users", "users"],
    ["APIKeys", "apiKeys"],
    ["apiKeys", "apiKeys"],
    ["user_sessions", "userSessions"],
    ["2fa", "x2Fa"],
  ])("%s -> %s", (input, output) => {
    expect(lowerCamelCase(input)).toBe(output);
  });
});

describe("singularize", () => {
  it.each([
    ["Users", "User"],
    ["UserSessions", "UserSession"],
    ["Categories", "Category"],
    ["Addresses", "Address"],
    ["Classes", "Class"],
    ["Statuses", "Status"],
    ["Bonuses", "Bonus"],
    ["Houses", "House"],
    ["Aliases", "Alias"],
    ["Boxes", "Box"],
    ["Batches", "Batch"],
    ["Caches", "Cache"],
    ["Hashes", "Hash"],
    ["Responses", "Response"],
    ["People", "Person"],
    ["Movies", "Movie"],
    ["APIKeys", "APIKey"],
    ["UserIDs", "UserID"],
    // Unchanged: the caller falls back to <TableVar>Row.
    ["Data", "Data"],
    ["News", "News"],
    ["Status", "Status"],
    ["Address", "Address"],
    ["Logs2024", "Logs2024"],
  ])("%s -> %s", (input, output) => {
    expect(singularize(input)).toBe(output);
  });
});

describe("file names", () => {
  it.each([
    ["users", "users.go"],
    ["userSessions", "user_sessions.go"],
    ["oauth2Tokens", "oauth2_tokens.go"],
    ["smokeTest", "smoke_test_table.go"],
    ["buildsLinux", "builds_linux_table.go"],
    ["filesWindows", "files_windows_table.go"],
    ["usersAmd64", "users_amd64_table.go"],
    ["usersLinuxArm64", "users_linux_arm64_table.go"],
    ["usersWasm", "users_wasm_table.go"],
    ["linux", "linux.go"],
    ["test", "test.go"],
    ["doc", "doc_table.go"],
    ["enums", "enums_table.go"],
    ["runtimePool", "runtime_pool_table.go"],
    ["runtimeStats", "runtime_stats_table.go"],
  ])("%s -> %s", (input, output) => {
    expect(tableFileName(input)).toBe(output);
  });

  it("snake-cases", () => {
    expect(snakeCase("APIKeys")).toBe("api_keys");
    expect(snakeCase("$")).toBe("x");
  });
});

describe("gofmt helpers", () => {
  it("quotes Go strings", () => {
    expect(goQuote('a"b\\c\n\t\u0001\u007f\ufeffé')).toBe('"a\\"b\\\\c\\n\\t\\x01\\x7f\\ufeffé"');
    expect(() => goQuote("\ud800")).toThrow(/lone UTF-16 surrogate/);
  });

  it("uses raw strings when it can", () => {
    expect(goStringLiteral('db:"a"')).toBe('`db:"a"`');
    expect(goStringLiteral("a`b")).toBe('"a`b"');
  });

  it("aligns cells like text/tabwriter", () => {
    expect(tabwrite("type T struct {\n\tA\vint\n\tLonger\vstring\n}\n")).toBe(
      "type T struct {\n\tA      int\n\tLonger string\n}\n",
    );
    // A form feed ends the alignment section; rune widths, not bytes, count.
    expect(tabwrite("{\n\tA:\v1,\f\tLonger:\v2,\n\tÄÄ:\v3,\n}\n")).toBe(
      "{\n\tA: 1,\n\tLonger: 2,\n\tÄÄ:     3,\n}\n",
    );
  });

  it("breaks composite literal sections like go/printer", () => {
    const long = "x".repeat(60);
    expect(compositeElementBreaks(["Table", "ID", "Name"])).toEqual([
      "newline",
      "newline",
      "newline",
    ]);
    expect(compositeElementBreaks(["Table", long, "B"])).toEqual(["newline", "section", "section"]);
    // 20 / 50 is exactly the 0.4 threshold.
    expect(compositeElementBreaks(["Table", "y".repeat(50), "z".repeat(20)])).toEqual([
      "newline",
      "section",
      "blank",
    ]);
  });
});

describe("runtime", () => {
  it("lists the runtime's package-level identifiers", () => {
    const names = readRuntimeFiles().flatMap((f) => packageIdentifiers(f.contents));
    expect(names).toEqual(
      expect.arrayContaining([
        "Pool",
        "UsePool",
        "Querier",
        "ErrNoRows",
        "Condition",
        "And",
        "Or",
        "Not",
        "Order",
        "Column",
        "OrderedColumn",
        "StringColumn",
        "Table",
        "Select",
        "NewTable",
        "NewColumn",
        "NewOrderedColumn",
        "NewStringColumn",
        "Query",
        "QueryOne",
        "QueryWith",
        "sqlWriter",
        "quoteIdent",
        "condTrue",
        "condFalse",
        "group",
        "defaultMaxConns",
        "poolMu",
        "injected",
        "envPool",
        "newEnvPool",
      ]),
    );
    expect(names).not.toContain("Where");
    expect(names).not.toContain("writeSQL");
  });

  it("parses grouped declarations", () => {
    const src =
      "package p\n\nvar (\n\ta, b = 1, 2\n\t// c\n\tc int\n)\n\nconst d = 1\n\nfunc (x T) M() {}\n";
    expect(packageIdentifiers(src)).toEqual(["a", "b", "c", "d"]);
  });
});
