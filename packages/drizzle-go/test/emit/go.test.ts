import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { goQuote } from "../../src/emit/gofmt.js";
import { emitGo } from "../../src/emit/index.js";
import { pascalCase } from "../../src/emit/naming.js";
import type { ColumnIR, ColumnKind, SchemaIR } from "../../src/ir/types.js";
import { type Fixture, fixtures, runtimeSourceDir } from "./fixtures.js";

// Builds each fixture's generated package in a temporary module and runs
// gofmt, go vet and go test on it. pgx must be in the module cache (run
// `go mod download` in go/runtime once); nothing is fetched.

const GO_TIMEOUT = 300_000;

const env = { ...process.env, GOFLAGS: "-mod=mod", GOPROXY: "off", GOTOOLCHAIN: "local" };

function run(cwd: string, command: string, args: string[]): string {
  const result = spawnSync(command, args, { cwd, env, encoding: "utf8" });
  if (result.error !== undefined) throw result.error;
  if (result.status !== 0) {
    throw new Error(
      `${command} ${args.join(" ")} failed (${String(result.status)}):\n${result.stdout}${result.stderr}`,
    );
  }
  return result.stdout;
}

const goStrings = (values: readonly string[]): string =>
  `[]string{${values.map((v) => goQuote(v)).join(", ")}}`;

/** A test that checks every table descriptor and row struct against the IR. */
function checksTest(ir: SchemaIR, packageName: string): string {
  const calls = ir.tables.map(
    (t) =>
      `\tcheckTable(t, ${pascalCase(t.exportName)}.Table, ${goQuote(t.schema ?? "")}, ${goQuote(t.name)}, ${goStrings(t.columns.map((c) => c.name))}, ${goStrings(t.columns.map((c) => c.key))})\n`,
  );
  return `package ${packageName}

import (
	"encoding/json"
	"maps"
	"reflect"
	"slices"
	"strings"
	"testing"
)

func checkTable[T any](t *testing.T, tbl Table[T], schema, name string, db, keys []string) {
	t.Helper()
	if tbl.schema != schema || tbl.name != name {
		t.Errorf("table %q.%q, want %q.%q", tbl.schema, tbl.name, schema, name)
	}
	if !slices.Equal(tbl.columns, db) {
		t.Errorf("%s: columns %q, want %q", name, tbl.columns, db)
	}
	typ := reflect.TypeFor[T]()
	dbTags := []string{}
	jsonNames := []string{}
	for i := range typ.NumField() {
		f := typ.Field(i)
		dbTags = append(dbTags, f.Tag.Get("db"))
		jsonName, _, _ := strings.Cut(f.Tag.Get("json"), ",")
		jsonNames = append(jsonNames, jsonName)
	}
	if !slices.Equal(dbTags, db) {
		t.Errorf("%s: db tags %q, want %q", name, dbTags, db)
	}
	if !slices.Equal(jsonNames, keys) {
		t.Errorf("%s: json tags %q, want %q", name, jsonNames, keys)
	}
	var zero T
	b, err := json.Marshal(zero)
	if err != nil {
		t.Fatalf("%s: marshal: %v", name, err)
	}
	var m map[string]json.RawMessage
	if err := json.Unmarshal(b, &m); err != nil {
		t.Fatalf("%s: unmarshal: %v", name, err)
	}
	got := slices.Sorted(maps.Keys(m))
	want := slices.Sorted(slices.Values(keys))
	if !slices.Equal(got, want) {
		t.Errorf("%s: JSON keys %q, want %q", name, got, want)
	}
}

func TestGeneratedTables(t *testing.T) {
${calls.join("")}}
`;
}

const usage: Record<string, string> = {
  "all-types": `package dbgen

import (
	"net/netip"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgtype"
)

func TestUsage(t *testing.T) {
	sql, args := Users.Where(Users.Email.Eq("a"), Users.Age.Gt(1)).OrderBy(Users.CreatedAt.Desc()).Limit(1).toSQL()
	want := \`SELECT "id", "email", "age", "role", "tags", "created_at" FROM "users" WHERE ("email" = $1 AND "age" > $2) ORDER BY "created_at" DESC LIMIT $3\`
	if sql != want || len(args) != 3 {
		t.Errorf("users: got %s %v", sql, args)
	}

	sql, _ = Sessions.Where(Sessions.Provider.Eq(AuthProviderOauthGoogle), Sessions.Token.Like("a%")).toSQL()
	want = \`SELECT "id", "user_id", "token", "provider", "expires_at" FROM "auth"."sessions" WHERE ("provider" = $1 AND "token" LIKE $2)\`
	if sql != want {
		t.Errorf("sessions: got %s", sql)
	}

	if !UserRoleAdmin.Valid() || UserRole("owner").Valid() {
		t.Error("UserRole.Valid")
	}
	if got := AuthProviderValues(); len(got) != 3 || got[1] != AuthProviderOauthGoogle || AuthProviderOauthGoogle != "oauth-google" {
		t.Errorf("AuthProviderValues: %v", got)
	}

	conds := []Condition{
		AllTypes.Smallint.Lt(1),
		AllTypes.Integer.Gte(2),
		AllTypes.Bigint.Lte(3),
		AllTypes.Real.Gt(1.5),
		AllTypes.Double.Gt(2.5),
		AllTypes.Numeric.Gt("1.10"),
		AllTypes.Boolean.Eq(true),
		AllTypes.Timestamp.Lt(time.Now()),
		AllTypes.Date.Gte(time.Now()),
		AllTypes.JSON.IsNull(),
		AllTypes.Bytea.Eq([]byte("x")),
		AllTypes.RoleNull.In(UserRoleAdmin, UserRoleMember),
		AllTypes.Roles.Eq([]UserRole{UserRoleAdmin}),
		AllTypes.Matrix.Eq([][]int32{{1}}),
		AllTypes.Blobs.Eq([][]byte{nil}),
		AllTypes.Prefix.Eq(netip.MustParsePrefix("10.0.0.0/8")),
		AllTypes.Prefixes.Eq(nil),
		AllTypes.Interval.Eq(pgtype.Interval{}),
		AllTypes.Labels.IsNotNull(),
		AllTypes.Text.ILike("a%"),
		AllTypes.UUIDNull.Eq("u"),
	}
	if _, args := AllTypes.Where(conds...).toSQL(); len(args) != 20 {
		t.Errorf("all_types: %d args", len(args))
	}

	var row AllType
	var _ *int16 = row.SmallintNull
	var _ *float32 = row.RealNull
	var _ *time.Time = row.DateNull
	var _ *UserRole = row.RoleNull
	var _ []UserRole = row.Roles
	var _ [][]int32 = row.Matrix
	var _ [][]byte = row.Blobs
	var _ []byte = row.ByteaNull
	var _ *netip.Prefix = row.PrefixNull
	var _ *pgtype.Interval = row.Interval
	var _ map[string]string = row.Labels
	var _ string = row.Numeric
}
`,
  naming: `package dbgen

import "testing"

func TestNamingUsage(t *testing.T) {
	sql, _ := Quotas.Table.Limit(2).Where(Quotas.Limit.Gt(5), Quotas.TableCol.Eq("x"), Quotas.Count.Lt(3)).toSQL()
	want := \`SELECT "id", "limit", "table", "count" FROM "quotas" WHERE ("limit" > $1 AND "table" = $2 AND "count" < $3) LIMIT $4\`
	if sql != want {
		t.Errorf("quotas: got %s", sql)
	}
	if sql, _ := Nothing.Where().toSQL(); sql != \`SELECT * FROM "nothing"\` {
		t.Errorf("nothing: got %s", sql)
	}
	if sql, _ := APIKeys.Where(APIKeys.Quoted.Eq("q"), APIKeys.Größe.Gt(1)).toSQL(); sql != \`SELECT "id", "user_id", "api_url", "https_enabled", "ip_address", "utf8_name", "user_ids", "2fa_secret", "html_body", "größe", "created_at", "dash", "we\` + "\`" + \`ird ""name""" FROM "api_keys" WHERE ("we\` + "\`" + \`ird ""name""" = $1 AND "größe" > $2)\` {
		t.Errorf("api_keys: got %s", sql)
	}

	var (
		_ Table[APIKey]         = APIKeys.Table
		_ Table[Category]       = Categories.Table
		_ Table[Address]        = Addresses.Table
		_ Table[Status]         = Statuses.Table
		_ Table[Person]         = People.Table
		_ Table[Cache]          = Caches.Table
		_ Table[Employee]       = StaffMembers.Table
		_ Table[DataRow]        = Data.Table
		_ Table[NewsRow]        = News.Table
		_ Table[OrdersRow]      = Orders.Table
		_ Table[UserRow]        = User.Table
		_ Table[UsersRow]       = Users.Table
		_ Table[Quota]          = Quotas.Table
		_ Table[DocRow]         = Doc.Table
		_ Table[SmokeTestRow]   = SmokeTest.Table
		_ Table[BuildsLinuxRow] = BuildsLinux.Table
		_ Table[RuntimePoolRow] = RuntimePool.Table
		_ Table[Oauth2Token]    = Oauth2Tokens.Table
		_ Table[WideRow]        = WideRows.Table
		_ Table[NothingRow]     = Nothing.Table
		_ Table[EdgeRow]        = EdgeRows.Table
	)

	if PriorityValue2 != "" || PriorityValue3 != "!!" || PriorityLow4 != "LOW" || PriorityValues5 != "values" || Priority2Fa != "2fa" {
		t.Error("Priority constants")
	}
	if !PriorityValue2.Valid() || !PriorityHigh.Valid() || Priority("x").Valid() || len(PriorityValues()) != 8 {
		t.Error("Priority.Valid")
	}
	if !HTTPMethodPost.Valid() || len(EmptyEnumValues()) != 0 || EmptyEnum("").Valid() {
		t.Error("enums")
	}
}
`,
};

/** Deterministic PRNG (mulberry32). */
function prng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Random tables with key lengths from 1 to ~90 bytes, multi-byte letters
 * and mixed types, to exercise gofmt's alignment and section-break rules.
 */
function randomSchema(seed: number): SchemaIR {
  const rand = prng(seed);
  const pick = <T>(items: readonly T[]): T => items[Math.floor(rand() * items.length)] as T;
  const kinds: ColumnKind[] = [
    "text",
    "integer",
    "bigint",
    "boolean",
    "timestamptz",
    "jsonb",
    "numeric",
    "bytea",
    "real",
    "custom",
  ];
  const letters = "abcdefghijklmnopqrstuvwxyzäößé名".split("");
  const word = (max: number): string =>
    Array.from({ length: 1 + Math.floor(rand() * max) }, () => pick(letters)).join("");
  const tables = Array.from({ length: 25 }, (_, ti) => {
    const used = new Set<string>();
    const columns: ColumnIR[] = [];
    const count = 1 + Math.floor(rand() * 14);
    for (let ci = 0; ci < count; ci++) {
      const key = word(pick([3, 8, 30, 60, 90]));
      if (used.has(pascalCase(key)) || pascalCase(key) === "Table") continue;
      used.add(pascalCase(key));
      const kind = pick(kinds);
      columns.push({
        key,
        name: `c${String(ci)}_${key}`,
        sqlType: kind,
        kind,
        ...(kind === "custom" ? { override: { goType: "netip.Prefix", import: "net/netip" } } : {}),
        dimensions: rand() < 0.2 ? 1 + Math.floor(rand() * 2) : 0,
        notNull: rand() < 0.5,
        primaryKey: false,
        hasDefault: false,
      });
    }
    return {
      exportName: `random${String(ti)}Table`,
      name: `random_${String(ti)}`,
      schema: undefined,
      columns,
      sourceFile: "schema.ts",
    };
  });
  return { tables, enums: [], warnings: [] };
}

const workDirs: string[] = [];
afterAll(() => {
  for (const dir of workDirs) rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});

const goFixtures: Fixture[] = [
  ...fixtures,
  { name: "random", ir: randomSchema(20261205), options: { packageName: "randomgen" } },
];

describe.each(goFixtures)("go toolchain: $name", ({ name, ir, options }: Fixture) => {
  it(
    "is gofmt-clean, vets and passes its usage test",
    () => {
      const root = mkdtempSync(join(tmpdir(), `drizzle-go-${name}-`));
      workDirs.push(root);
      const goMod = readFileSync(join(runtimeSourceDir, "go.mod"), "utf8").replace(
        /^module .*$/m,
        "module example.com/fixture",
      );
      writeFileSync(join(root, "go.mod"), goMod);
      copyFileSync(join(runtimeSourceDir, "go.sum"), join(root, "go.sum"));
      const pkg = join(root, "dbgen");
      mkdirSync(pkg);
      const { files } = emitGo(ir, options);
      for (const file of files) writeFileSync(join(pkg, file.path), file.contents);
      writeFileSync(join(pkg, "checks_test.go"), checksTest(ir, options.packageName ?? "dbgen"));
      const usageTest = usage[name];
      if (usageTest !== undefined) writeFileSync(join(pkg, "usage_test.go"), usageTest);

      const generated = files.map((f) => `dbgen/${f.path}`);
      const unformatted = run(root, "gofmt", ["-l", ...generated]);
      if (unformatted !== "") {
        throw new Error(`gofmt -l:\n${unformatted}\n${run(root, "gofmt", ["-d", ...generated])}`);
      }
      expect(run(root, "gofmt", ["-d", ...generated])).toBe("");
      run(root, "go", ["vet", "./dbgen/..."]);
      run(root, "go", ["test", "-count=1", "./dbgen/..."]);
    },
    GO_TIMEOUT,
  );
});
