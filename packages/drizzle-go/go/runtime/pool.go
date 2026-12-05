package dbgen

import (
	"context"
	"errors"
	"fmt"
	"math"
	"os"
	"strconv"
	"sync"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// defaultMaxConns is the pool size used when DRIZZLE_GO_MAX_CONNS is unset.
// All Go routes of a Next.js app share one process, so the pool is kept small.
const defaultMaxConns = 4

// ErrNoRows is returned by One and QueryOne when the query matched no rows.
// It is pgx.ErrNoRows, so errors.Is works with either name.
var ErrNoRows = pgx.ErrNoRows

// Querier runs a query. *pgxpool.Pool, *pgx.Conn and pgx.Tx all satisfy it.
type Querier interface {
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
}

// lazyPool holds the pool created from the environment on first use.
type lazyPool struct {
	once sync.Once
	pool *pgxpool.Pool
	err  error
}

var (
	poolMu   sync.RWMutex
	injected *pgxpool.Pool
	envPool  = &lazyPool{}
)

// Pool returns the shared connection pool.
//
// If a pool was injected with UsePool, that pool is returned. Otherwise the
// pool is created once, on first call, from the DATABASE_URL environment
// variable. MaxConns defaults to 4 and can be set with DRIZZLE_GO_MAX_CONNS
// (a positive integer). Configuration problems are returned as errors; the
// result of the first attempt is reused by later calls. No connection is
// opened until a query runs.
func Pool(ctx context.Context) (*pgxpool.Pool, error) {
	poolMu.RLock()
	p, lp := injected, envPool
	poolMu.RUnlock()
	if p != nil {
		return p, nil
	}
	lp.once.Do(func() {
		lp.pool, lp.err = newEnvPool(ctx)
	})
	return lp.pool, lp.err
}

// UsePool makes Pool return p from now on, whether or not Pool has already
// been called. A pool created earlier from DATABASE_URL is left open, since
// queries may still be using it. UsePool(nil) goes back to the pool built from
// the environment. If the schema has enum array columns, build p with
// LoadTypes as its AfterConnect hook.
func UsePool(p *pgxpool.Pool) {
	poolMu.Lock()
	injected = p
	poolMu.Unlock()
}

// enumArrayTypes are the enum array types the generated tables use, such as
// "_mood" or "auth._session_kind". Generated code adds them from an init
// function with registerEnumArrayTypes.
var enumArrayTypes []string

func registerEnumArrayTypes(names ...string) {
	enumArrayTypes = append(enumArrayTypes, names...)
}

// LoadTypes registers the schema's enum array types, and their enums, on conn.
// pgx cannot encode or scan an array of a type it does not know, such as a
// []Mood for a mood[] column, so the pool built from DATABASE_URL calls
// LoadTypes for every new connection. For a pool passed to UsePool, set it as
// the pool's AfterConnect hook. It does nothing when no table uses an enum
// array. Types missing from the database are skipped, so a connection opened
// before the migration that creates them does not know them.
func LoadTypes(ctx context.Context, conn *pgx.Conn) error {
	if len(enumArrayTypes) == 0 {
		return nil
	}
	if _, err := conn.LoadTypes(ctx, enumArrayTypes); err != nil {
		return fmt.Errorf("dbgen: load enum array types: %w", err)
	}
	return nil
}

func newEnvPool(ctx context.Context) (*pgxpool.Pool, error) {
	cfg, err := envPoolConfig()
	if err != nil {
		return nil, err
	}
	// The pool outlives the request that happened to create it.
	p, err := pgxpool.NewWithConfig(context.WithoutCancel(ctx), cfg)
	if err != nil {
		return nil, fmt.Errorf("dbgen: create pool: %w", err)
	}
	return p, nil
}

func envPoolConfig() (*pgxpool.Config, error) {
	url := os.Getenv("DATABASE_URL")
	if url == "" {
		return nil, errors.New("dbgen: DATABASE_URL is not set")
	}
	maxConns, err := envMaxConns()
	if err != nil {
		return nil, err
	}
	cfg, err := pgxpool.ParseConfig(url)
	if err != nil {
		return nil, fmt.Errorf("dbgen: parse DATABASE_URL: %w", err)
	}
	cfg.MaxConns = maxConns
	cfg.AfterConnect = LoadTypes
	if cfg.MinConns > cfg.MaxConns {
		cfg.MinConns = cfg.MaxConns
	}
	return cfg, nil
}

func envMaxConns() (int32, error) {
	s, ok := os.LookupEnv("DRIZZLE_GO_MAX_CONNS")
	if !ok || s == "" {
		return defaultMaxConns, nil
	}
	n, err := strconv.Atoi(s)
	if err != nil || n <= 0 || n > math.MaxInt32 {
		return 0, fmt.Errorf("dbgen: DRIZZLE_GO_MAX_CONNS must be a positive integer, got %q", s)
	}
	return int32(n), nil
}
