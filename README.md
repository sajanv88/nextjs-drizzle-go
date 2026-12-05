# nextjs-drizzle-go

drizzle-go generates a typed Go package from the Drizzle ORM schema of a Next.js app. Next.js `route.go` handlers import that package to query the same PostgreSQL database with row structs, enum types and a small query builder, so the TypeScript and Go sides of the app share one schema.

Usage, configuration and the generated Go API are documented in the package README: [packages/drizzle-go/README.md](packages/drizzle-go/README.md).

## Repository layout

| Path                  | Contents                                                                                                                                                  |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/drizzle-go` | The `drizzle-go` npm package: the CLI, the generator and `withDrizzleGo`. The Go query runtime that is copied into generated packages is in `go/runtime`. |
| `apps/example-next`   | A Next.js app that uses drizzle-go, with Go route handlers.                                                                                               |
| `packages/tsconfig`   | Shared TypeScript configs (`@repo/tsconfig`).                                                                                                             |

## Development

You need Node.js 26, pnpm 12, Go 1.25 or later, and Docker for the PostgreSQL tests.

```sh
pnpm install
```

Tasks run through Turborepo from the repository root:

```sh
pnpm build       # build packages
pnpm test        # run tests
pnpm lint        # Biome
pnpm typecheck   # TypeScript
```

### PostgreSQL integration tests

The integration tests run generated code against a real database. They build Go code offline, so pgx must be in the Go module cache first. Start PostgreSQL with Docker Compose and pass its URL in `TEST_DATABASE_URL`:

```sh
(cd packages/drizzle-go/go/runtime && go mod download)
docker compose up -d --wait
TEST_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:54329/drizzle_go_test pnpm test
```

Without `TEST_DATABASE_URL` these tests are skipped.

### Go runtime tests

The Go runtime has its own module and tests:

```sh
cd packages/drizzle-go/go/runtime
go test ./...   # unit tests; database tests are skipped
TEST_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:54329/drizzle_go_test go test ./...
```

## Example app

`apps/example-next` is a Next.js app with a Drizzle schema and Go route handlers (`route.go`) under `app/api`. To run it, start PostgreSQL and the dev server:

```sh
docker compose up -d --wait
pnpm --filter example-next dev
```
