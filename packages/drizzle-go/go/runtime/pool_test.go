package dbgen

import (
	"context"
	"errors"
	"os"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// A URL that parses but is never dialled: pools connect lazily.
const unusedURL = "postgres://u:p@127.0.0.1:1/db"

// resetPool clears the package's pool state now and again when t ends,
// closing any pool built from the environment.
func resetPool(t *testing.T) {
	t.Helper()
	reset := func() {
		poolMu.Lock()
		old := envPool
		injected = nil
		envPool = &lazyPool{}
		poolMu.Unlock()
		if old.pool != nil {
			old.pool.Close()
		}
	}
	reset()
	t.Cleanup(reset)
}

// setEnv sets or, for a nil value, unsets an environment variable for the
// duration of the test.
func setEnv(t *testing.T, key string, value *string) {
	t.Helper()
	t.Setenv(key, "") // registers restoration of the original value
	if value == nil {
		if err := os.Unsetenv(key); err != nil {
			t.Fatal(err)
		}
		return
	}
	t.Setenv(key, *value)
}

func ptr(s string) *string { return &s }

func TestPoolConfig(t *testing.T) {
	tests := []struct {
		name         string
		url          *string
		maxConns     *string
		wantErr      string
		wantMaxConns int32
	}{
		{name: "missing DATABASE_URL", wantErr: "DATABASE_URL is not set"},
		{name: "empty DATABASE_URL", url: ptr(""), wantErr: "DATABASE_URL is not set"},
		{name: "unparsable DATABASE_URL", url: ptr("postgres://u:p@host:notaport/db"), wantErr: "parse DATABASE_URL"},
		{name: "default MaxConns", url: ptr(unusedURL), wantMaxConns: 4},
		{name: "empty DRIZZLE_GO_MAX_CONNS uses default", url: ptr(unusedURL), maxConns: ptr(""), wantMaxConns: 4},
		{name: "DRIZZLE_GO_MAX_CONNS applied", url: ptr(unusedURL), maxConns: ptr("12"), wantMaxConns: 12},
		{name: "DRIZZLE_GO_MAX_CONNS overrides URL", url: ptr(unusedURL + "?pool_max_conns=50"), maxConns: ptr("7"), wantMaxConns: 7},
		{name: "DRIZZLE_GO_MAX_CONNS not a number", url: ptr(unusedURL), maxConns: ptr("abc"), wantErr: "DRIZZLE_GO_MAX_CONNS"},
		{name: "DRIZZLE_GO_MAX_CONNS zero", url: ptr(unusedURL), maxConns: ptr("0"), wantErr: "DRIZZLE_GO_MAX_CONNS"},
		{name: "DRIZZLE_GO_MAX_CONNS negative", url: ptr(unusedURL), maxConns: ptr("-3"), wantErr: "DRIZZLE_GO_MAX_CONNS"},
		{name: "DRIZZLE_GO_MAX_CONNS too large", url: ptr(unusedURL), maxConns: ptr("99999999999"), wantErr: "DRIZZLE_GO_MAX_CONNS"},
		{name: "bad DRIZZLE_GO_MAX_CONNS without URL reports URL", maxConns: ptr("abc"), wantErr: "DATABASE_URL is not set"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			resetPool(t)
			setEnv(t, "DATABASE_URL", tt.url)
			setEnv(t, "DRIZZLE_GO_MAX_CONNS", tt.maxConns)

			p, err := Pool(context.Background())
			if tt.wantErr != "" {
				if err == nil || !strings.Contains(err.Error(), tt.wantErr) {
					t.Fatalf("Pool() error = %v, want containing %q", err, tt.wantErr)
				}
				if p != nil {
					t.Errorf("Pool() returned a pool with an error")
				}
				return
			}
			if err != nil {
				t.Fatalf("Pool() error = %v", err)
			}
			if got := p.Config().MaxConns; got != tt.wantMaxConns {
				t.Errorf("MaxConns = %d, want %d", got, tt.wantMaxConns)
			}
			if p.Config().AfterConnect == nil {
				t.Error("AfterConnect is nil, want LoadTypes")
			}
			again, err := Pool(context.Background())
			if err != nil || again != p {
				t.Errorf("second Pool() = %p, %v; want the same pool %p", again, err, p)
			}
		})
	}
}

func TestPoolErrorsDoNotPanic(t *testing.T) {
	resetPool(t)
	setEnv(t, "DATABASE_URL", nil)
	ctx := context.Background()

	tests := []struct {
		name string
		run  func() error
	}{
		{"Table.All", func() error { _, err := Users.All(ctx); return err }},
		{"Table.One", func() error { _, err := Users.One(ctx); return err }},
		{"Table.Count", func() error { _, err := Users.Count(ctx); return err }},
		{"Select.All", func() error { _, err := Users.Where(Users.Age.IsNull()).All(ctx); return err }},
		{"Query", func() error { _, err := Query[User](ctx, "SELECT 1"); return err }},
		{"QueryOne", func() error { _, err := QueryOne[User](ctx, "SELECT 1"); return err }},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if err := tt.run(); err == nil || !strings.Contains(err.Error(), "DATABASE_URL") {
				t.Errorf("error = %v, want DATABASE_URL error", err)
			}
		})
	}
}

func TestUsePool(t *testing.T) {
	ctx := context.Background()
	newPool := func(t *testing.T) *pgxpool.Pool {
		t.Helper()
		p, err := pgxpool.New(ctx, unusedURL)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(p.Close)
		return p
	}

	t.Run("before Pool", func(t *testing.T) {
		resetPool(t)
		setEnv(t, "DATABASE_URL", nil)
		mine := newPool(t)
		UsePool(mine)
		got, err := Pool(ctx)
		if err != nil || got != mine {
			t.Fatalf("Pool() = %p, %v; want injected %p", got, err, mine)
		}
	})

	t.Run("after Pool, and reset with nil", func(t *testing.T) {
		resetPool(t)
		setEnv(t, "DATABASE_URL", ptr(unusedURL))
		fromEnv, err := Pool(ctx)
		if err != nil {
			t.Fatal(err)
		}
		mine := newPool(t)
		UsePool(mine)
		if got, err := Pool(ctx); err != nil || got != mine {
			t.Fatalf("Pool() = %p, %v; want injected %p", got, err, mine)
		}
		UsePool(nil)
		if got, err := Pool(ctx); err != nil || got != fromEnv {
			t.Fatalf("Pool() = %p, %v; want env pool %p", got, err, fromEnv)
		}
	})

	t.Run("injected pool hides env error", func(t *testing.T) {
		resetPool(t)
		setEnv(t, "DATABASE_URL", nil)
		if _, err := Pool(ctx); err == nil {
			t.Fatal("want error without DATABASE_URL")
		}
		mine := newPool(t)
		UsePool(mine)
		if got, err := Pool(ctx); err != nil || got != mine {
			t.Fatalf("Pool() = %p, %v; want injected %p", got, err, mine)
		}
	})
}

func TestErrNoRowsIsPgx(t *testing.T) {
	if !errors.Is(ErrNoRows, pgx.ErrNoRows) {
		t.Fatal("ErrNoRows is not pgx.ErrNoRows")
	}
}

// Compile-time checks that the usual pgx types satisfy Querier.
var (
	_ Querier = (*pgxpool.Pool)(nil)
	_ Querier = (*pgx.Conn)(nil)
	_ Querier = (pgx.Tx)(nil)
)
