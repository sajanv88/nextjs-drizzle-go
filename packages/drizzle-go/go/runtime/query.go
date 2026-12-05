package dbgen

import (
	"context"

	"github.com/jackc/pgx/v5"
)

// Query runs sql on the shared pool and scans every row into T, matching
// result columns to T's fields by their db tags. Use $1, $2, ... placeholders
// for args.
func Query[T any](ctx context.Context, sql string, args ...any) ([]T, error) {
	p, err := Pool(ctx)
	if err != nil {
		return nil, err
	}
	return QueryWith[T](ctx, p, sql, args...)
}

// QueryOne runs sql on the shared pool and scans the first row into T. It
// returns ErrNoRows when the query returns no rows.
func QueryOne[T any](ctx context.Context, sql string, args ...any) (T, error) {
	var zero T
	p, err := Pool(ctx)
	if err != nil {
		return zero, err
	}
	rows, err := p.Query(ctx, sql, args...)
	if err != nil {
		return zero, err
	}
	return pgx.CollectOneRow(rows, pgx.RowToStructByName[T])
}

// QueryWith is Query on q, such as a transaction or a single connection.
func QueryWith[T any](ctx context.Context, q Querier, sql string, args ...any) ([]T, error) {
	rows, err := q.Query(ctx, sql, args...)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByName[T])
}
