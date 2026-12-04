package dbgen

import (
	"context"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5"
)

// sqlWriter accumulates SQL text and its positional arguments.
type sqlWriter struct {
	sb   strings.Builder
	args []any
}

func (w *sqlWriter) write(s string) { w.sb.WriteString(s) }

func (w *sqlWriter) ident(name string) { w.sb.WriteString(quoteIdent(name)) }

// arg appends v to the argument list and writes its placeholder ($1, $2, ...).
func (w *sqlWriter) arg(v any) {
	w.args = append(w.args, v)
	w.sb.WriteString("$")
	w.sb.WriteString(strconv.Itoa(len(w.args)))
}

// quoteIdent double-quotes a PostgreSQL identifier, doubling embedded quotes.
func quoteIdent(name string) string {
	return `"` + strings.ReplaceAll(name, `"`, `""`) + `"`
}

// Condition is a boolean SQL expression used in WHERE clauses. Conditions are
// built only by this package: column methods (Eq, Lt, Like, ...) and And, Or
// and Not.
type Condition interface {
	writeSQL(w *sqlWriter)
}

type literalCond string

func (c literalCond) writeSQL(w *sqlWriter) { w.write(string(c)) }

const (
	condTrue  literalCond = "TRUE"
	condFalse literalCond = "FALSE"
)

type compareCond struct {
	column string
	op     string
	value  any
}

func (c compareCond) writeSQL(w *sqlWriter) {
	w.ident(c.column)
	w.write(" " + c.op + " ")
	w.arg(c.value)
}

type inCond struct {
	column string
	values []any
}

func (c inCond) writeSQL(w *sqlWriter) {
	w.ident(c.column)
	w.write(" IN (")
	for i, v := range c.values {
		if i > 0 {
			w.write(", ")
		}
		w.arg(v)
	}
	w.write(")")
}

type nullCond struct {
	column string
	not    bool
}

func (c nullCond) writeSQL(w *sqlWriter) {
	w.ident(c.column)
	if c.not {
		w.write(" IS NOT NULL")
	} else {
		w.write(" IS NULL")
	}
}

type groupCond struct {
	op    string // "AND" or "OR"
	conds []Condition
}

func (c groupCond) writeSQL(w *sqlWriter) {
	w.write("(")
	for i, cond := range c.conds {
		if i > 0 {
			w.write(" " + c.op + " ")
		}
		cond.writeSQL(w)
	}
	w.write(")")
}

type notCond struct {
	cond Condition
}

func (c notCond) writeSQL(w *sqlWriter) {
	w.write("NOT (")
	c.cond.writeSQL(w)
	w.write(")")
}

func group(op string, empty Condition, conds []Condition) Condition {
	kept := make([]Condition, 0, len(conds))
	for _, c := range conds {
		if c != nil {
			kept = append(kept, c)
		}
	}
	switch len(kept) {
	case 0:
		return empty
	case 1:
		return kept[0]
	default:
		return groupCond{op: op, conds: kept}
	}
}

// And is true when every condition is true. Nil conditions are skipped. With
// no non-nil conditions it renders TRUE; with one, that condition alone;
// otherwise the conditions joined by AND in parentheses.
func And(conds ...Condition) Condition { return group("AND", condTrue, conds) }

// Or is true when any condition is true. Nil conditions are skipped. With no
// non-nil conditions it renders FALSE; with one, that condition alone;
// otherwise the conditions joined by OR in parentheses.
func Or(conds ...Condition) Condition { return group("OR", condFalse, conds) }

// Not negates c, rendered as NOT (c). Not(nil) returns nil, so it is skipped
// like any other nil condition.
func Not(c Condition) Condition {
	if c == nil {
		return nil
	}
	return notCond{cond: c}
}

// Order is an ORDER BY term, made by a column's Asc or Desc method.
type Order struct {
	column string
	desc   bool
}

func (o Order) writeSQL(w *sqlWriter) {
	w.ident(o.column)
	if o.desc {
		w.write(" DESC")
	} else {
		w.write(" ASC")
	}
}

// Column is a table column whose values have type T. For nullable columns T
// is the base type (int32, not *int32).
type Column[T any] struct {
	name string
}

// NewColumn returns a column with the given database name.
func NewColumn[T any](name string) Column[T] { return Column[T]{name: name} }

// Eq is column = v.
func (c Column[T]) Eq(v T) Condition { return compareCond{c.name, "=", v} }

// Ne is column <> v.
func (c Column[T]) Ne(v T) Condition { return compareCond{c.name, "<>", v} }

// In is column IN (vs...). With no values it renders FALSE.
func (c Column[T]) In(vs ...T) Condition {
	if len(vs) == 0 {
		return condFalse
	}
	values := make([]any, len(vs))
	for i, v := range vs {
		values[i] = v
	}
	return inCond{column: c.name, values: values}
}

// IsNull is column IS NULL.
func (c Column[T]) IsNull() Condition { return nullCond{column: c.name} }

// IsNotNull is column IS NOT NULL.
func (c Column[T]) IsNotNull() Condition { return nullCond{column: c.name, not: true} }

// Asc orders by the column ascending.
func (c Column[T]) Asc() Order { return Order{column: c.name} }

// Desc orders by the column descending.
func (c Column[T]) Desc() Order { return Order{column: c.name, desc: true} }

// OrderedColumn is a column whose values can be compared with <, <=, >, >=.
type OrderedColumn[T any] struct {
	Column[T]
}

// NewOrderedColumn returns an ordered column with the given database name.
func NewOrderedColumn[T any](name string) OrderedColumn[T] {
	return OrderedColumn[T]{Column[T]{name: name}}
}

// Lt is column < v.
func (c OrderedColumn[T]) Lt(v T) Condition { return compareCond{c.name, "<", v} }

// Lte is column <= v.
func (c OrderedColumn[T]) Lte(v T) Condition { return compareCond{c.name, "<=", v} }

// Gt is column > v.
func (c OrderedColumn[T]) Gt(v T) Condition { return compareCond{c.name, ">", v} }

// Gte is column >= v.
func (c OrderedColumn[T]) Gte(v T) Condition { return compareCond{c.name, ">=", v} }

// StringColumn is a text column, which also supports pattern matching.
type StringColumn struct {
	OrderedColumn[string]
}

// NewStringColumn returns a text column with the given database name.
func NewStringColumn(name string) StringColumn {
	return StringColumn{NewOrderedColumn[string](name)}
}

// Like is column LIKE pattern.
func (c StringColumn) Like(pattern string) Condition {
	return compareCond{c.name, "LIKE", pattern}
}

// ILike is column ILIKE pattern (case-insensitive).
func (c StringColumn) ILike(pattern string) Condition {
	return compareCond{c.name, "ILIKE", pattern}
}

// Table describes a table whose rows scan into T. Generated code embeds it in
// a struct that also holds the table's columns.
type Table[T any] struct {
	schema  string
	name    string
	columns []string
}

// NewTable describes the table schema.name. An empty schema leaves the name
// unqualified. columns are the database column names in the order of T's
// fields; they form the SELECT list.
func NewTable[T any](schema, name string, columns ...string) Table[T] {
	return Table[T]{schema: schema, name: name, columns: append([]string(nil), columns...)}
}

func (t Table[T]) query() *Select[T] { return &Select[T]{table: t} }

// Where starts a query filtered by conds (see Select.Where).
func (t Table[T]) Where(conds ...Condition) *Select[T] { return t.query().Where(conds...) }

// OrderBy starts a query ordered by orders.
func (t Table[T]) OrderBy(orders ...Order) *Select[T] { return t.query().OrderBy(orders...) }

// Limit starts a query returning at most n rows.
func (t Table[T]) Limit(n int) *Select[T] { return t.query().Limit(n) }

// Offset starts a query skipping the first n rows.
func (t Table[T]) Offset(n int) *Select[T] { return t.query().Offset(n) }

// Using starts a query that runs on q instead of the shared pool.
func (t Table[T]) Using(q Querier) *Select[T] { return t.query().Using(q) }

// All returns every row of the table.
func (t Table[T]) All(ctx context.Context) ([]T, error) { return t.query().All(ctx) }

// One returns one row of the table, or ErrNoRows if it is empty.
func (t Table[T]) One(ctx context.Context) (T, error) { return t.query().One(ctx) }

// Count returns the number of rows in the table.
func (t Table[T]) Count(ctx context.Context) (int64, error) { return t.query().Count(ctx) }

// Select is a query on a Table. Every method returns a new *Select and leaves
// the receiver unchanged, so a partly built query can be reused.
type Select[T any] struct {
	table  Table[T]
	where  []Condition
	orders []Order
	limit  *int
	offset *int
	q      Querier
}

func (s *Select[T]) clone() *Select[T] {
	c := *s
	// Full slice expressions force append to copy instead of sharing.
	c.where = s.where[:len(s.where):len(s.where)]
	c.orders = s.orders[:len(s.orders):len(s.orders)]
	return &c
}

// Where adds conditions. All conditions, across calls, are combined with AND.
// Nil conditions are skipped.
func (s *Select[T]) Where(conds ...Condition) *Select[T] {
	c := s.clone()
	for _, cond := range conds {
		if cond != nil {
			c.where = append(c.where, cond)
		}
	}
	return c
}

// OrderBy appends ORDER BY terms.
func (s *Select[T]) OrderBy(orders ...Order) *Select[T] {
	c := s.clone()
	for _, o := range orders {
		if o.column != "" {
			c.orders = append(c.orders, o)
		}
	}
	return c
}

// Limit sets the maximum number of rows returned, replacing any earlier limit.
func (s *Select[T]) Limit(n int) *Select[T] {
	c := s.clone()
	c.limit = &n
	return c
}

// Offset sets the number of rows skipped, replacing any earlier offset.
func (s *Select[T]) Offset(n int) *Select[T] {
	c := s.clone()
	c.offset = &n
	return c
}

// Using makes the query run on q (a pool, connection or transaction) instead
// of the shared pool returned by Pool.
func (s *Select[T]) Using(q Querier) *Select[T] {
	c := s.clone()
	c.q = q
	return c
}

// All runs the query and returns every matching row. It returns an empty,
// non-nil slice when nothing matches.
func (s *Select[T]) All(ctx context.Context) ([]T, error) {
	q, err := s.querier(ctx)
	if err != nil {
		return nil, err
	}
	sql, args := s.toSQL()
	rows, err := q.Query(ctx, sql, args...)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByName[T])
}

// One runs the query with LIMIT 1 and returns the row, or ErrNoRows when
// nothing matches.
func (s *Select[T]) One(ctx context.Context) (T, error) {
	var zero T
	q, err := s.querier(ctx)
	if err != nil {
		return zero, err
	}
	sql, args := s.Limit(1).toSQL()
	rows, err := q.Query(ctx, sql, args...)
	if err != nil {
		return zero, err
	}
	return pgx.CollectOneRow(rows, pgx.RowToStructByName[T])
}

// Count returns the number of matching rows. Order, limit and offset are
// ignored.
func (s *Select[T]) Count(ctx context.Context) (int64, error) {
	q, err := s.querier(ctx)
	if err != nil {
		return 0, err
	}
	sql, args := s.countSQL()
	rows, err := q.Query(ctx, sql, args...)
	if err != nil {
		return 0, err
	}
	return pgx.CollectOneRow(rows, pgx.RowTo[int64])
}

func (s *Select[T]) querier(ctx context.Context) (Querier, error) {
	if s.q != nil {
		return s.q, nil
	}
	p, err := Pool(ctx)
	if err != nil {
		return nil, err
	}
	return p, nil
}

// toSQL renders the SELECT statement and its arguments. LIMIT and OFFSET are
// passed as placeholders, after the WHERE arguments.
func (s *Select[T]) toSQL() (string, []any) {
	var w sqlWriter
	w.write("SELECT ")
	if len(s.table.columns) == 0 {
		w.write("*")
	}
	for i, col := range s.table.columns {
		if i > 0 {
			w.write(", ")
		}
		w.ident(col)
	}
	s.writeFromWhere(&w)
	if len(s.orders) > 0 {
		w.write(" ORDER BY ")
		for i, o := range s.orders {
			if i > 0 {
				w.write(", ")
			}
			o.writeSQL(&w)
		}
	}
	if s.limit != nil {
		w.write(" LIMIT ")
		w.arg(int64(*s.limit))
	}
	if s.offset != nil {
		w.write(" OFFSET ")
		w.arg(int64(*s.offset))
	}
	return w.sb.String(), w.args
}

// countSQL renders SELECT count(*) with the same FROM and WHERE as toSQL.
func (s *Select[T]) countSQL() (string, []any) {
	var w sqlWriter
	w.write("SELECT count(*)")
	s.writeFromWhere(&w)
	return w.sb.String(), w.args
}

func (s *Select[T]) writeFromWhere(w *sqlWriter) {
	w.write(" FROM ")
	if s.table.schema != "" {
		w.ident(s.table.schema)
		w.write(".")
	}
	w.ident(s.table.name)
	if len(s.where) > 0 {
		w.write(" WHERE ")
		And(s.where...).writeSQL(w)
	}
}
