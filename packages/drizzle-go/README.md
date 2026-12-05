# drizzle-go

[![npm](https://img.shields.io/npm/v/drizzle-go/next?label=npm%40next)](https://www.npmjs.com/package/drizzle-go) [![CI](https://github.com/sajanv88/nextjs-drizzle-go/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/sajanv88/nextjs-drizzle-go/actions/workflows/ci.yml)

drizzle-go reads the Drizzle ORM schema of a Next.js app and generates a typed Go package from it. Next.js `route.go` handlers import that package to query the same PostgreSQL database with row structs, enum types and a small query builder. The Drizzle schema stays the single source of truth: change it, and the Go types follow.

The generated package reads data. It does not insert, update or delete rows, and it does not run migrations. Keep using Drizzle and drizzle-kit for those.

## Contents

- [Requirements](#requirements)
- [Quick start](#quick-start)
- [How it works](#how-it-works)
- [Using the generated package](#using-the-generated-package)
- [Type mapping](#type-mapping)
- [Overrides](#overrides)
- [Configuration](#configuration)
- [CLI](#cli)
- [Naming](#naming)
- [JavaScript-only schema features](#javascript-only-schema-features)
- [Deployment and CI](#deployment-and-ci)
- [Limitations](#limitations)
- [Troubleshooting](#troubleshooting)
- [License](#license)

## Requirements

- Next.js 16.5 or later, with Turbopack (the default bundler). Go routes do not work with webpack.
- drizzle-orm 1.x (1.0.0-rc.5 or later) and a `drizzle.config.*` with `dialect: "postgresql"`.
- PostgreSQL.
- Go 1.25 or later on `PATH` when you run `next dev` and `next build`. Next.js itself accepts Go 1.24, but the generated package depends on pgx v5.13, which needs Go 1.25. To use a Go binary that is not on `PATH`, set `TURBOPACK_GO` to its path. `next start` does not need Go.
- Node.js 22 or later.

## Quick start

These steps assume a Next.js app with a Drizzle schema such as:

```ts
// src/db/schema.ts
import { integer, pgEnum, snakeCase, text, timestamp, uuid } from "drizzle-orm/pg-core";

export const userRole = pgEnum("user_role", ["admin", "member"]);

export const users = snakeCase.table("users", {
  id: uuid().primaryKey().defaultRandom(),
  email: text().notNull().unique(),
  role: userRole().notNull().default("member"),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
});

export const posts = snakeCase.table("posts", {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  authorId: uuid()
    .notNull()
    .references(() => users.id),
  title: text().notNull(),
});
```

### 1. Install

```sh
pnpm add drizzle-go
```

### 2. Create the Go module

Run this in the Next.js app folder:

```sh
pnpm drizzle-go init
```

`init` does two things:

1. If neither the app folder nor any parent folder has a `go.mod`, it creates one in the app folder. The module path comes from the `name` in `package.json` (`@acme/web` becomes `acme/web`), or from `--module <path>`.
2. It runs `go get github.com/jackc/pgx/v5@v5.13.0 github.com/jackc/pgx/v5/pgxpool@v5.13.0`. This adds pgx and the modules its connection pool imports to `go.mod` and `go.sum`, and downloads them into the Go module cache. It needs network access.

```
drizzle-go: created /path/to/web/go.mod (module acme/web)
drizzle-go: added github.com/jackc/pgx/v5 to the module
drizzle-go: next, run "drizzle-go generate" or wrap next.config with withDrizzleGo
```

Commit `go.mod` and `go.sum`.

### 3. Wrap the Next.js config

```ts
// next.config.ts
import type { NextConfig } from "next";
import { withDrizzleGo } from "drizzle-go/next";

const nextConfig: NextConfig = {};

export default withDrizzleGo(nextConfig, {
  // any drizzle-go options: drizzleConfig, outDir, packageName, structNames, overrides
});
```

`withDrizzleGo` turns on Go routes (`experimental.goRoutes`) and generates the Go package whenever `next dev` or `next build` starts. In `next dev` it also regenerates when the schema changes. See [withDrizzleGo](#withdrizzlego).

You can also run the generator yourself with `pnpm drizzle-go generate`. See [CLI](#cli).

### 4. Write a route

The package is written to `dbgen/` next to `go.mod`, so its import path is `<module path>/dbgen`:

```go
// app/api/users/route.go
package route

import (
	"encoding/json"
	"log"
	"net/http"

	"acme/web/dbgen"
)

// GET /api/users
func GET(w http.ResponseWriter, r *http.Request) {
	users, err := dbgen.Users.
		OrderBy(dbgen.Users.CreatedAt.Desc()).
		Limit(50).
		All(r.Context())
	if err != nil {
		log.Printf("list users: %v", err)
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(users)
}
```

A route with a dynamic segment reads it with `r.PathValue`:

```go
// app/api/users/[id]/route.go
package route

import (
	"encoding/json"
	"errors"
	"log"
	"net/http"

	"acme/web/dbgen"
)

// GET /api/users/[id]
func GET(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")

	user, err := dbgen.Users.Where(dbgen.Users.ID.Eq(id)).One(r.Context())
	if errors.Is(err, dbgen.ErrNoRows) {
		http.NotFound(w, r)
		return
	}
	if err != nil {
		log.Printf("get user %s: %v", id, err)
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(user)
}
```

Rules for `route.go` files, set by Next.js:

- The package name can be anything except `main`. These examples use `package route`.
- Handlers are exported functions named after HTTP methods, with the signature `func GET(w http.ResponseWriter, r *http.Request)`. They must be in `route.go` itself. Put shared code in another package of the module.
- Every `route.go` must belong to the same Go module (the nearest `go.mod` above it).
- Do not create files named `zz_next_route_*.go` or a function named `ParamValues`. Next.js generates them.

### 5. Run it

Set `DATABASE_URL` (for example in `.env.local`) and start the dev server:

```sh
# .env.local
DATABASE_URL=postgres://user:password@localhost:5432/app
```

```sh
pnpm next dev
```

`GET /api/users` returns:

```json
[
  {
    "id": "0b6c...",
    "email": "a@example.com",
    "role": "admin",
    "createdAt": "2026-12-05T07:05:25.517174Z"
  }
]
```

The JSON keys are the TypeScript property names from the schema, so the response has the same shape as a Drizzle row in TypeScript (except for the value formats listed under [Type mapping](#type-mapping)).

## How it works

1. drizzle-go loads `drizzle.config.*` from the app folder and evaluates every schema module it lists, using the app's own `drizzle-orm`. It does not connect to the database.
2. It reads the exported tables and enums and maps each column to a Go type.
3. It writes a Go package into `<Go module root>/dbgen`: `doc.go`, `enums.go` (when the schema has enums), three `runtime_*.go` files with the query code, and one file per table. Only files whose content changed are rewritten. Generated files that no longer correspond to a table are deleted; files without the `// Code generated by drizzle-go. DO NOT EDIT.` header are never touched.
4. Next.js compiles the `route.go` files, which import the package.

For the schema above, `dbgen/users.go` contains:

```go
// Code generated by drizzle-go. DO NOT EDIT.

package dbgen

import "time"

// User is a row of the "users" table.
type User struct {
	ID        string    `db:"id" json:"id"`
	Email     string    `db:"email" json:"email"`
	Role      UserRole  `db:"role" json:"role"`
	CreatedAt time.Time `db:"created_at" json:"createdAt"`
}

// usersTable describes the "users" table and its columns.
type usersTable struct {
	Table[User]
	ID        StringColumn
	Email     StringColumn
	Role      Column[UserRole]
	CreatedAt OrderedColumn[time.Time]
}

// Users is the "users" table.
var Users = usersTable{
	Table:     NewTable[User]("", "users", "id", "email", "role", "created_at"),
	ID:        NewStringColumn("id"),
	Email:     NewStringColumn("email"),
	Role:      NewColumn[UserRole]("role"),
	CreatedAt: NewOrderedColumn[time.Time]("created_at"),
}
```

Each table gets a row struct (`User`) and a table variable (`Users`) that holds one column descriptor per column. The `db` tag is the column name in the database; the `json` tag is the TypeScript property key.

The generated package depends only on the Go standard library and `github.com/jackc/pgx/v5`.

You can commit `dbgen/` or add it to `.gitignore`. `withDrizzleGo` regenerates it at the start of every `next dev` and `next build`.

## Using the generated package

The examples below use the Quick start schema and `import "acme/web/dbgen"`.

### Queries

Start a query from a table variable and finish it with `All`, `One` or `Count`:

| Method                          | Effect                                                                                                           |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `Where(conds ...Condition)`     | Adds conditions. All conditions, across calls, are joined with `AND`. `nil` conditions are skipped.              |
| `OrderBy(orders ...Order)`      | Appends `ORDER BY` terms, made with a column's `Asc()` or `Desc()`.                                              |
| `Limit(n int)`, `Offset(n int)` | Sets `LIMIT` / `OFFSET`, replacing an earlier value.                                                             |
| `Using(q Querier)`              | Runs the query on `q` (a transaction, connection or pool) instead of the shared pool.                            |
| `All(ctx) ([]T, error)`         | Returns every matching row. Returns an empty, non-nil slice when nothing matches, so it encodes to `[]` in JSON. |
| `One(ctx) (T, error)`           | Runs the query with `LIMIT 1`. Returns `dbgen.ErrNoRows` when nothing matches.                                   |
| `Count(ctx) (int64, error)`     | Returns `count(*)` of the matching rows. Order, limit and offset are ignored.                                    |

Every method returns a new query and leaves the one it was called on unchanged, so you can build a base query once and reuse it:

```go
func GET(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	query := r.URL.Query()

	role := dbgen.UserRole(query.Get("role"))
	if role != "" && !role.Valid() {
		http.Error(w, "unknown role", http.StatusBadRequest)
		return
	}
	page, _ := strconv.Atoi(query.Get("page"))

	// Nil conditions are skipped, so optional filters need no branching.
	var byRole dbgen.Condition
	if role != "" {
		byRole = dbgen.Users.Role.Eq(role)
	}
	users := dbgen.Users.Where(
		dbgen.Users.Email.ILike("%@example.com"),
		byRole,
	)

	total, err := users.Count(ctx)
	if err != nil {
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}
	// users is not changed by OrderBy, Limit or Offset: each returns a new query.
	rows, err := users.
		OrderBy(dbgen.Users.Email.Asc()).
		Limit(20).
		Offset(20 * page).
		All(ctx)
	if err != nil {
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]any{"total": total, "users": rows})
}
```

### Conditions

Column descriptors build conditions. Every value is sent as a query parameter (`$1`, `$2`, ...), never spliced into the SQL.

| Descriptor         | Used for                                                      | Methods                                                |
| ------------------ | ------------------------------------------------------------- | ------------------------------------------------------ |
| `Column[T]`        | `boolean`, `json`, `jsonb`, `bytea`, enums, arrays, overrides | `Eq`, `Ne`, `In`, `IsNull`, `IsNotNull`, `Asc`, `Desc` |
| `OrderedColumn[T]` | integers, floats, `numeric`, timestamps, `date`               | the above, plus `Lt`, `Lte`, `Gt`, `Gte`               |
| `StringColumn`     | `text`, `varchar`, `char`, `uuid`                             | the above, plus `Like`, `ILike`                        |

- `T` is always the non-null type, even for nullable columns: a nullable `integer` column is `OrderedColumn[int32]`, so you write `Age.Eq(30)`, not a pointer. Use `IsNull()` and `IsNotNull()` to test for `NULL`.
- `In()` with no values renders `FALSE`.
- `dbgen.And(...)`, `dbgen.Or(...)` and `dbgen.Not(c)` combine conditions. They skip `nil` conditions. `And()` with nothing left renders `TRUE`; `Or()` with nothing left renders `FALSE`. `Not(nil)` is `nil`.

```go
posts, err := dbgen.Posts.Where(
	dbgen.Or(
		dbgen.Posts.Title.Like("Draft:%"),
		dbgen.Posts.ID.In(1, 2, 3),
	),
	dbgen.Not(dbgen.Posts.ID.Gte(100)),
).All(ctx)
```

There are no joins, aggregates or column subsets in the builder. Use raw SQL for those.

### Raw SQL

`dbgen.Query[T]` runs SQL on the shared pool and scans each row into `T` by `db` tag. `T` can be a generated row struct or your own struct. Its fields and the result columns must match one to one by name (this is pgx's `RowToStructByName`): an extra column or an extra field is an error.

```go
type authorStats struct {
	AuthorID string `db:"author_id" json:"authorId"`
	Email    string `db:"email" json:"email"`
	Posts    int64  `db:"posts" json:"posts"`
}

func GET(w http.ResponseWriter, r *http.Request) {
	stats, err := dbgen.Query[authorStats](r.Context(), `
		SELECT p.author_id, u.email, count(*) AS posts
		FROM posts p JOIN users u ON u.id = p.author_id
		WHERE u.role = $1
		GROUP BY p.author_id, u.email
		ORDER BY posts DESC`, dbgen.UserRoleMember)
	if err != nil {
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(stats)
}
```

| Function                                          | Effect                                                                     |
| ------------------------------------------------- | -------------------------------------------------------------------------- |
| `Query[T](ctx, sql, args...) ([]T, error)`        | Every row, on the shared pool.                                             |
| `QueryOne[T](ctx, sql, args...) (T, error)`       | The first row, on the shared pool. Returns `ErrNoRows` when there is none. |
| `QueryWith[T](ctx, q, sql, args...) ([]T, error)` | Every row, on `q`: a transaction, connection or pool.                      |

### Enums

Each `pgEnum` becomes a string type with one constant per value, a `Valid()` method and a `<Enum>Values()` function:

```go
// UserRole is the "user_role" enum.
type UserRole string

const (
	UserRoleAdmin  UserRole = "admin"
	UserRoleMember UserRole = "member"
)

func (e UserRole) Valid() bool
func UserRoleValues() []UserRole
```

Use `Valid()` to check input before it reaches a query, as in the `role` example above.

### Transactions

`dbgen.Pool(ctx)` returns the shared `*pgxpool.Pool`. Begin a transaction on it and pass the transaction to `Using` or `QueryWith`. A read-only, repeatable-read transaction gives several queries the same snapshot:

```go
import (
	"encoding/json"
	"net/http"

	"github.com/jackc/pgx/v5"

	"acme/web/dbgen"
)

func GET(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	pool, err := dbgen.Pool(ctx)
	if err != nil {
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}
	// Both queries see the same snapshot of the database.
	tx, err := pool.BeginTx(ctx, pgx.TxOptions{
		IsoLevel:   pgx.RepeatableRead,
		AccessMode: pgx.ReadOnly,
	})
	if err != nil {
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}
	defer tx.Rollback(ctx)

	users, err := dbgen.Users.Using(tx).Count(ctx)
	if err != nil {
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}
	posts, err := dbgen.QueryWith[dbgen.Post](ctx, tx,
		`SELECT id, author_id, title FROM posts ORDER BY id`)
	if err != nil {
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}
	if err := tx.Commit(ctx); err != nil {
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]any{"users": users, "posts": posts})
}
```

`dbgen.Querier` is the interface `Using` and `QueryWith` accept. `*pgxpool.Pool`, `*pgx.Conn` and `pgx.Tx` all satisfy it.

The generated package has no insert, update or delete helpers. If a Go route must write, use pgx directly on the pool from `dbgen.Pool(ctx)` (for example `pool.Exec`).

### Connection pool

The first query creates the shared pool from environment variables:

| Variable               | Meaning                                                                         |
| ---------------------- | ------------------------------------------------------------------------------- |
| `DATABASE_URL`         | PostgreSQL connection string. Required. Anything `pgxpool.ParseConfig` accepts. |
| `DRIZZLE_GO_MAX_CONNS` | Maximum connections in the pool. A positive integer. Default `4`.               |

Configuration errors (no `DATABASE_URL`, a malformed URL, a bad `DRIZZLE_GO_MAX_CONNS`) are returned by the first query, and by every later one. Creating the pool does not open a connection; the first query does.

`.env*` files, such as `.env.local`, reach Go through `os.Getenv` in both `next dev` and `next start`. The `env` key of `next.config` does not apply to Go routes.

To build the pool yourself, call `dbgen.UsePool` before the first query. If any table has an enum array column, set `dbgen.LoadTypes` as the pool's `AfterConnect` hook; the pool built from `DATABASE_URL` already does this. A package with an `init` function, imported by each route, is one place to do it:

```go
// dbsetup/pool.go
package dbsetup

import (
	"context"
	"os"

	"github.com/jackc/pgx/v5/pgxpool"

	"acme/web/dbgen"
)

func init() {
	cfg, err := pgxpool.ParseConfig(os.Getenv("DATABASE_URL"))
	if err != nil {
		panic(err)
	}
	cfg.MaxConns = 8
	cfg.AfterConnect = dbgen.LoadTypes // needed for enum array columns
	pool, err := pgxpool.NewWithConfig(context.Background(), cfg)
	if err != nil {
		panic(err)
	}
	dbgen.UsePool(pool)
}
```

```go
// app/api/events/route.go
import (
	_ "acme/web/dbsetup" // sets up the pool before the first request

	"acme/web/dbgen"
)
```

`UsePool(nil)` switches back to the pool built from the environment.

`LoadTypes` registers the enum array types (`_user_role`, or `auth._session_kind` outside `public`) on a connection. Without it, pgx cannot encode or scan a `[]UserRole`. It does nothing when no table has an enum array column. It skips types that do not exist in the database yet, so a connection opened before the migration that creates them will not know them; restart the server after such a migration.

### Errors

- `dbgen.ErrNoRows` is `pgx.ErrNoRows`. `One` and `QueryOne` return it when nothing matches. Check it with `errors.Is`.
- Every other error comes from pgx or PostgreSQL, unchanged.

## Type mapping

| PostgreSQL type (Drizzle column)                       | Go type                                        | Nullable column                   |
| ------------------------------------------------------ | ---------------------------------------------- | --------------------------------- |
| `text`, `varchar`, `char`                              | `string`                                       | `*string`                         |
| `uuid`                                                 | `string`                                       | `*string`                         |
| `smallint`, `smallserial`                              | `int16`                                        | `*int16`                          |
| `integer`, `serial`                                    | `int32`                                        | `*int32`                          |
| `bigint`, `bigserial` (every `mode`)                   | `int64`                                        | `*int64`                          |
| `real`                                                 | `float32`                                      | `*float32`                        |
| `double precision`                                     | `float64`                                      | `*float64`                        |
| `numeric`, `decimal` (every `mode`)                    | `string`                                       | `*string`                         |
| `boolean`                                              | `bool`                                         | `*bool`                           |
| `timestamp`, `timestamp with time zone` (every `mode`) | `time.Time`                                    | `*time.Time`                      |
| `date` (every `mode`)                                  | `time.Time`                                    | `*time.Time`                      |
| `json`, `jsonb`                                        | `json.RawMessage`                              | `json.RawMessage` (nil is `NULL`) |
| `bytea`                                                | `[]byte`                                       | `[]byte` (nil is `NULL`)          |
| `pgEnum`                                               | the generated enum type, e.g. `UserRole`       | `*UserRole`                       |
| any array, e.g. `text().array()`                       | a slice per dimension: `[]string`, `[][]int32` | the same slice (nil is `NULL`)    |

Notes:

- Nullable columns become pointers, except where a nil value already means `NULL`: `json`/`jsonb`, `bytea`, arrays, and override types that are pointers, slices, maps, `any`, `interface{}` or `json.RawMessage`.
- Drizzle's `mode` option changes only the TypeScript type. `bigint({ mode: "number" })` is still `int64`, `numeric({ mode: "number" })` is still `string`, and `timestamp({ mode: "string" })` is still `time.Time`.
- `numeric` is a string so no precision is lost. pgx returns the value as PostgreSQL formats it, with one exception: zero comes back as `"0"`, without the column's scale (`"0"`, not `"0.00"`). Comparisons such as `Price.Gt("1.5")` still compare numerically in PostgreSQL.
- pgx returns `timestamp with time zone` values in the Go process's local time zone, and `timestamp` and `date` values in UTC.
- `time.Time` encodes to JSON in RFC 3339 format, so a `date` value `2024-01-02` is `"2024-01-02T00:00:00Z"`. This differs from Drizzle's string modes.
- `json`/`jsonb` values are copied into JSON responses as they are. `[]byte` values encode as base64.
- Arrays of enums need `LoadTypes` on the connection (see [Connection pool](#connection-pool)).
- Any other type (`interval`, `inet`, `cidr`, `point`, `time`, `vector`, custom types, ...) stops generation with an error until you add an override.

## Overrides

Overrides choose the Go type for a column. Use them for types the built-in mapping does not cover, or to replace a built-in choice.

```ts
// drizzle-go.config.ts
import { defineConfig } from "drizzle-go";

export default defineConfig({
  overrides: {
    // By SQL type: every column of that type.
    types: {
      interval: { goType: "pgtype.Interval", import: "github.com/jackc/pgx/v5/pgtype" },
      point: { goType: "pgtype.Point", import: "github.com/jackc/pgx/v5/pgtype" },
      cidr: { goType: "netip.Prefix", import: "net/netip" },
    },
    // By column: one column. Wins over a type override.
    columns: {
      "events.client_ip": { goType: "netip.Addr", import: "net/netip" },
    },
  },
});
```

- Precedence: a column override wins over a type override, which wins over the built-in mapping.
- `types` keys are the base SQL type in lower case, without parameters or `[]`: `interval`, `inet`, `point`, `time`, `time with time zone`, `numeric`. `numeric(10, 2)` and `numeric[]` columns both use the `numeric` key.
- `columns` keys use database names, not TypeScript keys: `table.column` for tables in `public`, `schema.table.column` for others. A key that matches no column is an error, so typos do not pass silently.
- Type overrides do not apply to enum columns. Column overrides do.
- `goType` is a Go type expression: `string`, `netip.Prefix`, `[]string`, `map[string]string`, `*pgtype.Interval`. `import` is the import path it needs. There is no import alias, so `goType` must use the package's own name.
- An array column gets a slice of the override type: an `inet[]` column with `inet` mapped to `netip.Prefix` is `[]netip.Prefix`.
- A nullable column gets a pointer to the override type, unless that type is already nil-able (pointer, slice, map, `any`, `interface{}`, `json.RawMessage`).
- Override columns use the plain `Column[T]` descriptor: `Eq`, `Ne`, `In`, `IsNull`, `IsNotNull`, `Asc`, `Desc`.

The Go type must be one pgx can scan the column into. pgx reads most of these types in binary format, so `string` does not work for every type. Tested with pgx v5.13:

| PostgreSQL type                                  | Works                                                                      | Does not work |
| ------------------------------------------------ | -------------------------------------------------------------------------- | ------------- |
| `interval`                                       | `pgtype.Interval`                                                          | `string`      |
| `inet`                                           | `netip.Prefix` (any value); `netip.Addr` (host addresses only, no netmask) | `string`      |
| `cidr`                                           | `netip.Prefix`                                                             | `string`      |
| `point`                                          | `pgtype.Point`                                                             | `string`      |
| `time`                                           | `string`, `pgtype.Time`                                                    |               |
| `time with time zone`, `macaddr`, `xml`, `money` | `string`                                                                   |               |
| ranges (`int4range`, ...), `tsvector`            |                                                                            | `string`      |

`pgtype.Interval` encodes to JSON as a struct (`{"Microseconds":...,"Days":1,"Months":0,"Valid":true}`). Convert it yourself if your API needs another format.

## Configuration

drizzle-go needs no configuration when the app has a `drizzle.config.*` and the output can go to `dbgen/`.

### Options

| Option          | Default                  | Meaning                                                                                                                                                                               |
| --------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `drizzleConfig` | found automatically      | Path to `drizzle.config.*`, relative to the app folder. Without it, drizzle-go looks for `drizzle.config.ts`, `.mts`, `.cts`, `.js`, `.mjs`, `.cjs` in the app folder, in that order. |
| `outDir`        | `"dbgen"`                | Output folder, relative to the Go module root (the folder with `go.mod`). It must be inside the module, so `route.go` files can import it.                                            |
| `packageName`   | last element of `outDir` | Go package name. Falls back to `dbgen` when the folder name is not a Go identifier. Must be lower case letters, digits and underscores.                                               |
| `structNames`   | `{}`                     | Row struct names keyed by the table's export name, e.g. `{ people: "Person", news: "Article" }`.                                                                                      |
| `overrides`     | `{}`                     | `{ types, columns }`. See [Overrides](#overrides).                                                                                                                                    |

The import path of the package is `<module path>/<outDir>`. If `go.mod` is in a parent folder (for example at the root of a monorepo), `dbgen/` is created next to it, not in the app folder.

From `drizzle.config.*`, drizzle-go reads `dialect` (must be `"postgresql"`) and `schema`. `schema` can be a file, a folder (every `.ts`, `.mts`, `.cts`, `.js`, `.mjs`, `.cjs` module in it, recursively, except `.d.ts`), a glob, or an array of these, relative to the config file. Other settings, such as `casing`, are not read; column names come from the table definitions (explicit names, `snakeCase.table`, `camelCase.table`).

### drizzle-go.config.ts

Put options in `drizzle-go.config.ts` (or `.mts`, `.js`, `.mjs`) in the app folder. Both the CLI and `withDrizzleGo` read it.

```ts
// drizzle-go.config.ts
import { defineConfig } from "drizzle-go";

export default defineConfig({
  outDir: "internal/db",
  packageName: "db",
  structNames: { people: "Person" },
  overrides: {
    types: { interval: { goType: "pgtype.Interval", import: "github.com/jackc/pgx/v5/pgtype" } },
  },
});
```

`defineConfig` only adds types; it returns the object unchanged.

### withDrizzleGo

```ts
// next.config.ts
import type { NextConfig } from "next";
import { withDrizzleGo } from "drizzle-go/next";

const nextConfig: NextConfig = {};

export default withDrizzleGo(nextConfig, {
  outDir: "dbgen",
  watch: true,
});
```

`withDrizzleGo(nextConfig, options)` returns a Next.js config function. When Next.js loads the config for `next dev` or `next build`:

- It generates the Go package once, before the Go routes compile. Only changed files are written, so it is safe when Next.js loads the config more than once.
- In `next dev` it also watches the schema and regenerates when it changes. Pass `watch: false` to turn this off.
- It sets `experimental.goRoutes = true`, unless you set `experimental.goRoutes` yourself.
- It checks that pgx is in the Go module cache. In `next build` a missing pgx is an error that tells you to run `drizzle-go init` or `go mod download`. In `next dev` it is a warning.
- It prints schema warnings (see [JavaScript-only schema features](#javascript-only-schema-features)) and name-collision warnings once.

`next start` does no generation.

Options are the same as in `drizzle-go.config.ts`, plus `watch`. Options passed to `withDrizzleGo` win over `drizzle-go.config.ts`. `structNames`, `overrides.types` and `overrides.columns` are merged key by key; for the other options the `withDrizzleGo` value replaces the file's.

## CLI

```
drizzle-go <command> [options]
```

| Command            | Effect                                                                                                                                                                                             |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `init`             | Creates `go.mod` if neither the app folder nor a parent has one, then runs `go get` for pgx v5.13.0 and its `pgxpool` package. Running it again keeps the existing `go.mod`.                       |
| `generate`         | Generates the Go package. Prints warnings, then a summary such as `generated package dbgen in dbgen (7 written, 0 unchanged)`. Warns if pgx is not in `go.mod` or the module cache.                |
| `generate --watch` | Generates, then regenerates when a schema module, `drizzle.config.*` or `drizzle-go.config.*` changes. A failed run prints the error and leaves the previous output in place. Stop it with Ctrl+C. |

| Option            | Meaning                                                                     |
| ----------------- | --------------------------------------------------------------------------- |
| `--cwd <dir>`     | The Next.js app folder. Default: the current folder.                        |
| `--config <file>` | Path to `drizzle.config.*`, relative to `--cwd`.                            |
| `--out <dir>`     | Output folder, relative to the Go module root. Default `dbgen`.             |
| `--module <path>` | Module path for a new `go.mod` (`init` only). Ignored when `go.mod` exists. |
| `--watch`, `-w`   | Watch mode (`generate` only).                                               |
| `--help`, `-h`    | Show help.                                                                  |

`--config` and `--out` win over `drizzle-go.config.ts`. The CLI exits with code 1 on any error.

The CLI uses the `go` command from `PATH`, or the one in `TURBOPACK_GO` when it is set.

The package also exports `generate`, `init`, `watchSchema`, `defineConfig` and their types for use from scripts.

## Naming

| Schema                                | Go                                                                         |
| ------------------------------------- | -------------------------------------------------------------------------- |
| Table export `users`                  | Table variable `Users`, row struct `User`, file `users.go`                 |
| Table export `people`                 | `People`, `Person`, `people.go`                                            |
| Table export `categories`             | `Categories`, `Category`, `categories.go`                                  |
| Table export `news`                   | `News`, `NewsRow`, `news.go`                                               |
| Column key `userId`                   | Field `UserID`, tags `db:"user_id" json:"userId"` (with `snakeCase.table`) |
| Column key `apiUrl`                   | Field `APIURL`                                                             |
| Enum export `userRole`, value `admin` | Type `UserRole`, constant `UserRoleAdmin`                                  |
| Enum value `oauth-google`             | Constant `...OauthGoogle`                                                  |

- Go names are PascalCase with Go's initialisms in upper case (`ID`, `URL`, `API`, `JSON`, `UUID`, `HTTP`, `IP`, `DB`, ...).
- Row structs are the singular of the table variable. When the singular is the same as the plural, or the name is already taken, the struct is `<Table>Row`. Set `structNames` to choose a name.
- Field names come from the TypeScript key; the `db` tag is the database column name; the `json` tag is the TypeScript key.
- A column whose field would be `Table` is renamed `TableCol`, with a warning. A field named `Where`, `OrderBy`, `Limit`, `Offset`, `Using`, `All`, `One` or `Count` hides that method on the table variable; drizzle-go warns, and you call the method as `Users.Table.Where(...)`.
- Files are the snake_case export name plus `.go`. `_table` is added when the name would end in `_test`, would end in a GOOS or GOARCH name (`_windows`, `_arm64`, ...), or would clash with `doc.go`, `enums.go` or `runtime_*.go`.
- Names that still collide (two tables or enums mapping to the same Go identifier) stop generation with an error that lists them.

## JavaScript-only schema features

Some Drizzle column features run in JavaScript, not in the database. Go code and other database clients do not see them, so drizzle-go prints a warning for each use:

```
drizzle-go: warning: events.id: $defaultFn runs in JavaScript only. Rows written outside Drizzle won't get this default.
drizzle-go: warning: events.updated_at: $onUpdate runs in JavaScript only. Rows updated outside Drizzle won't get this value.
drizzle-go: warning: events.name: $type narrows the TypeScript type only. Go uses the column's SQL type (src/db/events.ts:11).
```

- `$defaultFn` / `$default` and `$onUpdate` / `$onUpdateFn`: the value is computed by Drizzle in TypeScript. Rows inserted or updated any other way, including with pgx from a Go route, do not get it. Prefer a SQL default (`.default(...)`, `.defaultNow()`, `.defaultRandom()`) when other clients write to the table.
- `$type<T>()`: it narrows the TypeScript type only. `text().$type<"a" | "b">()` is still `string` in Go. Use a `pgEnum` to get a Go enum type. `$type` leaves no trace at run time, so drizzle-go finds these calls by parsing the schema source. Calls inside a helper object that tables spread in (`...timestamps`) are reported for each table that uses the helper.

The warnings do not stop generation.

## Deployment and CI

### Go modules at build time

`next build` does not download Go modules: it builds Go routes with `GOPROXY=off`. Every module the routes need must already be in the Go module cache. In CI and in Docker builds, run `go mod download` in the folder that holds `go.mod` before `next build`:

```sh
pnpm install --frozen-lockfile
go mod download        # in the Go module root
pnpm next build
```

Go 1.25 or later must be on `PATH` (or in `TURBOPACK_GO`) on the build machine. `next start` does not need Go.

Next.js does not support vendoring (`vendor/`), `go.work` files or versioned `replace` directives for Go routes. Routes are built without cgo (`CGO_ENABLED=0`).

### Build output

Go routes are compiled for the operating system and architecture of the build machine. There is no cross-compilation: build on the same platform you deploy to, for example inside the Docker image you ship.

`output: "standalone"` works. The Go executable is copied into `.next/standalone`.

### Processes and pool size

- `next dev` compiles each route to its own executable and runs it as its own process. Each route has its own pool, with up to `DRIZZLE_GO_MAX_CONNS` (default 4) connections. Ten routes can hold up to 40 connections. Keep the value small in development.
- `next build` links all Go routes into one executable that runs as one process. Every route shares one pool. Size `DRIZZLE_GO_MAX_CONNS` for the whole server, and multiply by the number of server instances when you check the database's connection limit.

Set `DATABASE_URL` (and `DRIZZLE_GO_MAX_CONNS` if you need it) in the runtime environment or in a `.env*` file. Go reads them at run time, not at build time.

## Limitations

- Read only: no generated inserts, updates or deletes. Use pgx directly for writes from Go.
- No relations: Drizzle relations are not read, and the builder has no joins. Use raw SQL.
- No migrations. Keep using drizzle-kit.
- PostgreSQL only. MySQL and SQLite schemas are rejected.
- Drizzle ORM 1.x only (1.0.0-rc.5 or later). Older releases are not supported.
- Only exported tables and enums are generated. Views are not.
- Override types are referenced by package name; import aliases are not supported.

## Troubleshooting

**`next build` fails with `module lookup disabled by GOPROXY=off`.** pgx (or another module) is not in the module cache of the build machine. Run `go mod download` in the Go module root before `next build`. On a new machine, `drizzle-go init` also fills the cache.

**`next build` fails with `missing go.sum entry for module providing package github.com/jackc/puddle/v2`.** The go.mod lists pgx but not the modules pgxpool imports. Run `drizzle-go init` again, or `go get github.com/jackc/pgx/v5/pgxpool@v5.13.0`, and commit go.mod and go.sum.

**`drizzle-go: these columns have no Go mapping`.** A column has a SQL type the built-in mapping does not cover. Add an override for its type or for the column:

```
drizzle-go: these columns have no Go mapping. Add an override with a Go type pgx can scan, e.g.
  overrides: { types: { interval: { goType: "pgtype.Interval", import: "github.com/jackc/pgx/v5/pgtype" } } }
  or per column: overrides: { columns: { "<table>.<column>": { ... } } }
  events.duration: unsupported SQL type "interval" (src/db/events.ts)
  events.client_ip: unsupported SQL type "inet" (src/db/events.ts)
```

Check the [table of working types](#overrides): `string` does not work for `interval`, `inet` or `point`.

**`overrides.columns has keys that match no column`.** Column override keys use database names (`created_at`, not `createdAt`), and `schema.table.column` for tables outside `public`.

**`go mod tidy` or `go vet ./...` fails with `malformed import path ... invalid char '['`.** Next.js route folders such as `[id]` are not valid Go import paths. Use `go mod tidy -e`, which reports the error and still updates `go.mod`, and run `go vet` on specific packages, such as `go vet ./dbgen/...`.

**`unable to encode []dbgen.UserRole ... unknown type` or `cannot scan unknown type ... into *[]dbgen.UserRole`.** pgx does not know the enum array type. With your own pool, set `cfg.AfterConnect = dbgen.LoadTypes` before `dbgen.UsePool`. If the enum was created after the server started, restart it.

**`dbgen: DATABASE_URL is not set`.** The Go process has no `DATABASE_URL`. Put it in `.env.local` (development) or in the server environment.

**`drizzle-go: no go.mod found`.** Run `drizzle-go init` in the app folder.

**`drizzle-go: generated Go identifiers collide`.** Two schema names map to the same Go name. Rename one export, or set `structNames` for row structs.

**Windows: the port is still in use after stopping `next dev`.** Stopping `next dev` from some terminals leaves the Go route processes running. End the whole process tree of the Node.js process:

```sh
taskkill /PID <pid> /T /F
```

## License

[MIT](LICENSE)
