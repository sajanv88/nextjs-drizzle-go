package dbgen

import (
	"context"
	"errors"
	"os"
	"reflect"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	aliceID = "00000000-0000-0000-0000-000000000001"
	bobID   = "00000000-0000-0000-0000-000000000002"
	carolID = "00000000-0000-0000-0000-000000000003"
	daveID  = "00000000-0000-0000-0000-000000000004"
	eveID   = "00000000-0000-0000-0000-000000000005"
)

func day(d int) time.Time { return time.Date(2026, 1, d, 12, 0, 0, 0, time.UTC) }

var dropStatements = []string{
	`DROP TABLE IF EXISTS drizzle_go_auth.sessions`,
	`DROP SCHEMA IF EXISTS drizzle_go_auth`,
	`DROP TABLE IF EXISTS users`,
	`DROP TYPE IF EXISTS user_role`,
}

var setupStatements = []string{
	`CREATE TYPE user_role AS ENUM ('admin', 'member')`,
	`CREATE TABLE users (
		id uuid PRIMARY KEY,
		email text NOT NULL UNIQUE,
		age int4,
		role user_role NOT NULL,
		tags text[],
		created_at timestamptz NOT NULL
	)`,
	`INSERT INTO users (id, email, age, role, tags, created_at) VALUES
		('` + aliceID + `', 'alice@example.com', 30, 'admin', '{a,b}', '2026-01-01 12:00:00+00'),
		('` + bobID + `', 'bob@example.com', NULL, 'member', NULL, '2026-01-02 12:00:00+00'),
		('` + carolID + `', 'carol@test.org', 25, 'member', '{}', '2026-01-03 12:00:00+00'),
		('` + daveID + `', 'Dave@Example.com', 41, 'member', '{x}', '2026-01-04 12:00:00+00')`,
	`CREATE SCHEMA drizzle_go_auth`,
	`CREATE TABLE drizzle_go_auth.sessions (
		id uuid PRIMARY KEY,
		user_id uuid NOT NULL REFERENCES users (id),
		token text NOT NULL,
		expires_at timestamptz NOT NULL
	)`,
	`INSERT INTO drizzle_go_auth.sessions (id, user_id, token, expires_at) VALUES
		('10000000-0000-0000-0000-000000000001', '` + aliceID + `', 'tok-b', '2026-02-01 00:00:00+00'),
		('10000000-0000-0000-0000-000000000002', '` + aliceID + `', 'tok-a', '2026-02-02 00:00:00+00'),
		('10000000-0000-0000-0000-000000000003', '` + carolID + `', 'tok-c', '2026-02-03 00:00:00+00')`,
}

// integrationPool connects to TEST_DATABASE_URL, recreates the test schema
// and injects the pool with UsePool. It skips the test when the variable is
// unset.
func integrationPool(t *testing.T) *pgxpool.Pool {
	t.Helper()
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("TEST_DATABASE_URL is not set")
	}
	resetPool(t)
	ctx := context.Background()
	p, err := pgxpool.New(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(p.Close)
	exec := func(stmts []string) {
		t.Helper()
		for _, s := range stmts {
			if _, err := p.Exec(ctx, s); err != nil {
				t.Fatalf("%s: %v", s, err)
			}
		}
	}
	exec(dropStatements)
	exec(setupStatements)
	t.Cleanup(func() { exec(dropStatements) })
	UsePool(p)
	return p
}

func emails(users []User) []string {
	out := make([]string, len(users))
	for i, u := range users {
		out[i] = u.Email
	}
	return out
}

func TestIntegrationBuilder(t *testing.T) {
	integrationPool(t)
	ctx := context.Background()
	byCreated := Users.CreatedAt.Asc()

	tests := []struct {
		name string
		run  func() ([]User, error)
		want []string
	}{
		{
			name: "All ordered",
			run:  func() ([]User, error) { return Users.OrderBy(byCreated).All(ctx) },
			want: []string{"alice@example.com", "bob@example.com", "carol@test.org", "Dave@Example.com"},
		},
		{
			name: "All descending",
			run:  func() ([]User, error) { return Users.OrderBy(Users.CreatedAt.Desc()).All(ctx) },
			want: []string{"Dave@Example.com", "carol@test.org", "bob@example.com", "alice@example.com"},
		},
		{
			name: "IsNull on nullable column",
			run:  func() ([]User, error) { return Users.Where(Users.Age.IsNull()).All(ctx) },
			want: []string{"bob@example.com"},
		},
		{
			name: "IsNotNull and Gt",
			run: func() ([]User, error) {
				return Users.Where(Users.Age.IsNotNull(), Users.Age.Gt(25)).OrderBy(byCreated).All(ctx)
			},
			want: []string{"alice@example.com", "Dave@Example.com"},
		},
		{
			name: "Lte",
			run:  func() ([]User, error) { return Users.Where(Users.Age.Lte(30)).OrderBy(byCreated).All(ctx) },
			want: []string{"alice@example.com", "carol@test.org"},
		},
		{
			name: "Eq on enum",
			run:  func() ([]User, error) { return Users.Where(Users.Role.Eq(UserRoleAdmin)).All(ctx) },
			want: []string{"alice@example.com"},
		},
		{
			name: "Ne on enum",
			run:  func() ([]User, error) { return Users.Where(Users.Role.Ne(UserRoleAdmin)).OrderBy(byCreated).All(ctx) },
			want: []string{"bob@example.com", "carol@test.org", "Dave@Example.com"},
		},
		{
			name: "In on uuid",
			run:  func() ([]User, error) { return Users.Where(Users.ID.In(bobID, daveID)).OrderBy(byCreated).All(ctx) },
			want: []string{"bob@example.com", "Dave@Example.com"},
		},
		{
			name: "In on enum",
			run: func() ([]User, error) {
				return Users.Where(Users.Role.In(UserRoleAdmin, UserRoleMember)).OrderBy(byCreated).All(ctx)
			},
			want: []string{"alice@example.com", "bob@example.com", "carol@test.org", "Dave@Example.com"},
		},
		{
			name: "empty In matches nothing",
			run:  func() ([]User, error) { return Users.Where(Users.Role.In()).All(ctx) },
			want: []string{},
		},
		{
			name: "Like is case-sensitive",
			run: func() ([]User, error) {
				return Users.Where(Users.Email.Like("%@example.com")).OrderBy(byCreated).All(ctx)
			},
			want: []string{"alice@example.com", "bob@example.com"},
		},
		{
			name: "ILike",
			run: func() ([]User, error) {
				return Users.Where(Users.Email.ILike("%@EXAMPLE.com")).OrderBy(byCreated).All(ctx)
			},
			want: []string{"alice@example.com", "bob@example.com", "Dave@Example.com"},
		},
		{
			name: "Or",
			run: func() ([]User, error) {
				return Users.Where(Or(Users.Role.Eq(UserRoleAdmin), Users.Age.IsNull())).OrderBy(byCreated).All(ctx)
			},
			want: []string{"alice@example.com", "bob@example.com"},
		},
		{
			name: "Not and And",
			run: func() ([]User, error) {
				return Users.Where(Not(And(Users.Role.Eq(UserRoleMember), Users.Age.IsNotNull()))).OrderBy(byCreated).All(ctx)
			},
			want: []string{"alice@example.com", "bob@example.com"},
		},
		{
			name: "Gte on timestamptz",
			run:  func() ([]User, error) { return Users.Where(Users.CreatedAt.Gte(day(3))).OrderBy(byCreated).All(ctx) },
			want: []string{"carol@test.org", "Dave@Example.com"},
		},
		{
			name: "Lt on timestamptz",
			run:  func() ([]User, error) { return Users.Where(Users.CreatedAt.Lt(day(2))).All(ctx) },
			want: []string{"alice@example.com"},
		},
		{
			name: "Eq on text array",
			run:  func() ([]User, error) { return Users.Where(Users.Tags.Eq([]string{"a", "b"})).All(ctx) },
			want: []string{"alice@example.com"},
		},
		{
			name: "Limit and Offset",
			run:  func() ([]User, error) { return Users.OrderBy(byCreated).Limit(2).Offset(1).All(ctx) },
			want: []string{"bob@example.com", "carol@test.org"},
		},
		{
			name: "multiple orders",
			run: func() ([]User, error) {
				return Users.OrderBy(Users.Role.Asc(), Users.CreatedAt.Desc()).All(ctx)
			},
			want: []string{"alice@example.com", "Dave@Example.com", "carol@test.org", "bob@example.com"},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := tt.run()
			if err != nil {
				t.Fatal(err)
			}
			if got == nil {
				t.Fatal("All returned a nil slice")
			}
			if g := emails(got); !reflect.DeepEqual(g, tt.want) {
				t.Errorf("got %q, want %q", g, tt.want)
			}
		})
	}
}

func TestIntegrationOneAndCount(t *testing.T) {
	integrationPool(t)
	ctx := context.Background()

	t.Run("One scans every column type", func(t *testing.T) {
		got, err := Users.Where(Users.ID.Eq(aliceID)).One(ctx)
		if err != nil {
			t.Fatal(err)
		}
		age := int32(30)
		want := User{ID: aliceID, Email: "alice@example.com", Age: &age, Role: UserRoleAdmin, Tags: []string{"a", "b"}, CreatedAt: day(1)}
		if !got.CreatedAt.Equal(want.CreatedAt) {
			t.Errorf("CreatedAt = %v, want %v", got.CreatedAt, want.CreatedAt)
		}
		got.CreatedAt = want.CreatedAt
		if !reflect.DeepEqual(got, want) {
			t.Errorf("got %+v, want %+v", got, want)
		}
	})

	t.Run("One scans NULLs as nil", func(t *testing.T) {
		got, err := Users.Where(Users.Email.Eq("bob@example.com")).One(ctx)
		if err != nil {
			t.Fatal(err)
		}
		if got.Age != nil || got.Tags != nil {
			t.Errorf("Age = %v, Tags = %#v; want nil, nil", got.Age, got.Tags)
		}
	})

	t.Run("One applies LIMIT 1 over a larger limit", func(t *testing.T) {
		got, err := Users.OrderBy(Users.CreatedAt.Desc()).Limit(3).Offset(1).One(ctx)
		if err != nil {
			t.Fatal(err)
		}
		if got.Email != "carol@test.org" {
			t.Errorf("got %s, want carol@test.org", got.Email)
		}
	})

	t.Run("Table.One", func(t *testing.T) {
		if _, err := Users.One(ctx); err != nil {
			t.Fatal(err)
		}
	})

	t.Run("One with no match is ErrNoRows", func(t *testing.T) {
		_, err := Users.Where(Users.Email.Eq("nobody@example.com")).One(ctx)
		if !errors.Is(err, ErrNoRows) || !errors.Is(err, pgx.ErrNoRows) {
			t.Fatalf("err = %v, want ErrNoRows", err)
		}
	})

	counts := []struct {
		name string
		run  func() (int64, error)
		want int64
	}{
		{"Table.Count", func() (int64, error) { return Users.Count(ctx) }, 4},
		{"Count with conditions ignores order and limit", func() (int64, error) {
			return Users.Where(Users.Role.Eq(UserRoleMember)).OrderBy(Users.Email.Asc()).Limit(1).Offset(1).Count(ctx)
		}, 3},
		{"Count with no match", func() (int64, error) { return Users.Where(Users.Age.Gt(100)).Count(ctx) }, 0},
		{"Count on schema-qualified table", func() (int64, error) { return Sessions.Count(ctx) }, 3},
	}
	for _, tt := range counts {
		t.Run(tt.name, func(t *testing.T) {
			got, err := tt.run()
			if err != nil {
				t.Fatal(err)
			}
			if got != tt.want {
				t.Errorf("Count = %d, want %d", got, tt.want)
			}
		})
	}

	t.Run("schema-qualified table All", func(t *testing.T) {
		got, err := Sessions.Where(Sessions.UserID.Eq(aliceID)).OrderBy(Sessions.Token.Asc()).All(ctx)
		if err != nil {
			t.Fatal(err)
		}
		if len(got) != 2 || got[0].Token != "tok-a" || got[1].Token != "tok-b" {
			t.Errorf("got %+v, want tok-a, tok-b", got)
		}
	})
}

func TestIntegrationRawQueries(t *testing.T) {
	integrationPool(t)
	ctx := context.Background()
	const userSelect = `SELECT id, email, age, role, tags, created_at FROM users`

	type roleCount struct {
		Role UserRole `db:"role"`
		N    int64    `db:"n"`
	}

	t.Run("Query", func(t *testing.T) {
		got, err := Query[User](ctx, userSelect+` WHERE age > $1 ORDER BY created_at`, 26)
		if err != nil {
			t.Fatal(err)
		}
		if g, want := emails(got), []string{"alice@example.com", "Dave@Example.com"}; !reflect.DeepEqual(g, want) {
			t.Errorf("got %q, want %q", g, want)
		}
	})

	t.Run("Query into a custom struct", func(t *testing.T) {
		got, err := Query[roleCount](ctx, `SELECT role, count(*) AS n FROM users GROUP BY role ORDER BY role`)
		if err != nil {
			t.Fatal(err)
		}
		want := []roleCount{{UserRoleAdmin, 1}, {UserRoleMember, 3}}
		if !reflect.DeepEqual(got, want) {
			t.Errorf("got %+v, want %+v", got, want)
		}
	})

	t.Run("Query with no rows returns empty slice", func(t *testing.T) {
		got, err := Query[User](ctx, userSelect+` WHERE false`)
		if err != nil {
			t.Fatal(err)
		}
		if got == nil || len(got) != 0 {
			t.Errorf("got %#v, want empty non-nil slice", got)
		}
	})

	t.Run("QueryOne", func(t *testing.T) {
		got, err := QueryOne[User](ctx, userSelect+` WHERE email = $1`, "bob@example.com")
		if err != nil {
			t.Fatal(err)
		}
		if got.ID != bobID || got.Age != nil || got.Role != UserRoleMember {
			t.Errorf("got %+v", got)
		}
	})

	t.Run("QueryOne with no rows is ErrNoRows", func(t *testing.T) {
		_, err := QueryOne[User](ctx, userSelect+` WHERE email = $1`, "nobody")
		if !errors.Is(err, ErrNoRows) {
			t.Fatalf("err = %v, want ErrNoRows", err)
		}
	})

	t.Run("Query reports SQL errors", func(t *testing.T) {
		if _, err := Query[User](ctx, `SELECT * FROM no_such_table`); err == nil {
			t.Fatal("want error")
		}
	})
}

func TestIntegrationTransaction(t *testing.T) {
	p := integrationPool(t)
	ctx := context.Background()

	tx, err := p.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	if _, err := tx.Exec(ctx,
		`INSERT INTO users (id, email, age, role, tags, created_at) VALUES ($1, $2, $3, $4, $5, $6)`,
		eveID, "eve@example.com", int32(22), UserRoleAdmin, []string{"new"}, day(5)); err != nil {
		t.Fatal(err)
	}

	byEve := Users.Where(Users.Email.Eq("eve@example.com"))

	t.Run("Using tx sees uncommitted row", func(t *testing.T) {
		got, err := byEve.Using(tx).One(ctx)
		if err != nil {
			t.Fatal(err)
		}
		if got.ID != eveID || got.Tags[0] != "new" {
			t.Errorf("got %+v", got)
		}
	})

	t.Run("pool does not see uncommitted row", func(t *testing.T) {
		if _, err := byEve.One(ctx); !errors.Is(err, ErrNoRows) {
			t.Fatalf("err = %v, want ErrNoRows", err)
		}
	})

	t.Run("Table.Using Count", func(t *testing.T) {
		n, err := Users.Using(tx).Count(ctx)
		if err != nil || n != 5 {
			t.Fatalf("Count = %d, %v; want 5", n, err)
		}
	})

	t.Run("QueryWith tx", func(t *testing.T) {
		got, err := QueryWith[User](ctx, tx, `SELECT id, email, age, role, tags, created_at FROM users WHERE role = $1 ORDER BY created_at`, UserRoleAdmin)
		if err != nil {
			t.Fatal(err)
		}
		if g, want := emails(got), []string{"alice@example.com", "eve@example.com"}; !reflect.DeepEqual(g, want) {
			t.Errorf("got %q, want %q", g, want)
		}
	})

	if err := tx.Rollback(ctx); err != nil {
		t.Fatal(err)
	}
	if n, err := Users.Count(ctx); err != nil || n != 4 {
		t.Fatalf("after rollback Count = %d, %v; want 4", n, err)
	}
}

// pgx knows no enum array type until LoadTypes registers it: without it a
// []UserRole can be neither sent as a user_role[] parameter nor scanned.
func TestIntegrationEnumArrays(t *testing.T) {
	integrationPool(t)
	old := enumArrayTypes
	t.Cleanup(func() { enumArrayTypes = old })
	enumArrayTypes = nil
	registerEnumArrayTypes("_user_role", "_no_such_enum")
	ctx := context.Background()

	type row struct {
		Roles []UserRole `db:"roles"`
	}
	const sql = `SELECT $1::user_role[] AS roles`
	want := row{Roles: []UserRole{UserRoleMember, UserRoleAdmin}}
	check := func(t *testing.T) {
		t.Helper()
		got, err := QueryOne[row](ctx, sql, want.Roles)
		if err != nil {
			t.Fatal(err)
		}
		if !reflect.DeepEqual(got, want) {
			t.Errorf("got %+v, want %+v", got, want)
		}
	}

	t.Run("pool from DATABASE_URL", func(t *testing.T) {
		UsePool(nil)
		t.Setenv("DATABASE_URL", os.Getenv("TEST_DATABASE_URL"))
		check(t)
	})

	t.Run("UsePool with LoadTypes as AfterConnect", func(t *testing.T) {
		cfg, err := pgxpool.ParseConfig(os.Getenv("TEST_DATABASE_URL"))
		if err != nil {
			t.Fatal(err)
		}
		cfg.AfterConnect = LoadTypes
		p, err := pgxpool.NewWithConfig(ctx, cfg)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(p.Close)
		UsePool(p)
		check(t)
	})
}

func TestIntegrationPoolFromEnv(t *testing.T) {
	integrationPool(t)
	UsePool(nil)
	t.Setenv("DATABASE_URL", os.Getenv("TEST_DATABASE_URL"))
	t.Setenv("DRIZZLE_GO_MAX_CONNS", "2")
	ctx := context.Background()

	n, err := Users.Count(ctx)
	if err != nil || n != 4 {
		t.Fatalf("Count = %d, %v; want 4", n, err)
	}
	p, err := Pool(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if p.Config().MaxConns != 2 {
		t.Errorf("MaxConns = %d, want 2", p.Config().MaxConns)
	}
}
