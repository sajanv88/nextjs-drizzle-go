# nextjs-drizzle-go

[![npm](https://img.shields.io/npm/v/drizzle-go/next?label=npm%40next)](https://www.npmjs.com/package/drizzle-go) [![CI](https://github.com/sajanv88/nextjs-drizzle-go/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/sajanv88/nextjs-drizzle-go/actions/workflows/ci.yml)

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

`apps/example-next` is a Next.js app with a Drizzle schema (`src/db/schema.ts`) and three Go route handlers under `app/api`:

| Route                 | Shows                                                             |
| --------------------- | ----------------------------------------------------------------- |
| `GET /api/users`      | The query builder: `OrderBy`, `Limit` and an enum `?role=` filter |
| `GET /api/users/[id]` | `One`, `Count` and a filtered list for one user                   |
| `GET /api/posts`      | A raw SQL join with `dbgen.Query[T]`                              |

Its `next.config.ts` uses `withDrizzleGo`, so `dbgen/` is generated when Next.js starts and regenerated when the schema changes. Docker Compose creates a separate `example_next` database for it, so the integration tests never touch its data. PostgreSQL only runs that setup on an empty volume: if you started the container before, run `docker compose down -v` once.

```sh
pnpm install && pnpm build
docker compose up -d --wait
cd apps/example-next
cp .env.example .env.local
go mod download     # Next.js builds Go offline, so fill the module cache first
pnpm db:migrate     # apply the migrations in drizzle/
pnpm db:seed        # replace all users and posts with sample rows
pnpm dev            # or `pnpm dev` at the repository root to run every dev task
```

Then open `http://localhost:3000/api/users`.

`db:seed` deletes every row in `users` and `posts` first, so only point `DATABASE_URL` at a database you use for the example.

After changing `src/db/schema.ts`, create a migration with `pnpm db:generate`, review the SQL it writes to `drizzle/`, commit it, and apply it with `pnpm db:migrate`. `dbgen/` follows the schema file on its own; the database only changes when you migrate.

## Releasing

Pushing a version tag on a commit in `main` publishes `drizzle-go` to npm:

```sh
git switch main && git pull
git tag v0.1.0
git push origin v0.1.0
```

The `Release` workflow checks the tag, runs the full CI suite, sets the package version from the tag, publishes with npm provenance and creates a GitHub release with the package attached. Tags with a pre-release suffix, such as `v0.2.0-rc.1`, are published under the `next` dist-tag and marked as pre-releases; the rest go to `latest`. `package.json` keeps version `0.0.0` in the repository.

The workflow uses npm trusted publishing, so no npm token is stored in GitHub. `drizzle-go` on npmjs.com must list this repository, the workflow file `release.yml` and the environment `npm` as a trusted publisher. The placeholder `0.0.1` was published by hand because npm only accepts a trusted publisher for a package that already exists, so the first tag must be higher than `v0.0.1`.

## License

[MIT](LICENSE)
