package dbgen

import (
	"reflect"
	"testing"
	"time"
)

const userCols = `SELECT "id", "email", "age", "role", "tags", "created_at"`

func TestSelectSQL(t *testing.T) {
	ts := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	authUsers := NewTable[User]("auth", "users", "id", "email")
	weird := NewTable[User](`my"schema`, `we"ird`, `i"d`, "email")
	weirdCol := NewStringColumn(`na"me`)
	noCols := NewTable[User]("", "t")

	tests := []struct {
		name     string
		build    func() *Select[User]
		count    bool // render Count's SQL instead of the SELECT
		wantSQL  string
		wantArgs []any
	}{
		{
			name:    "no conditions",
			build:   func() *Select[User] { return Users.Where() },
			wantSQL: userCols + ` FROM "users"`,
		},
		{
			name:     "Eq",
			build:    func() *Select[User] { return Users.Where(Users.Email.Eq("a@x.io")) },
			wantSQL:  userCols + ` FROM "users" WHERE "email" = $1`,
			wantArgs: []any{"a@x.io"},
		},
		{
			name:     "Ne on enum",
			build:    func() *Select[User] { return Users.Where(Users.Role.Ne(UserRoleAdmin)) },
			wantSQL:  userCols + ` FROM "users" WHERE "role" <> $1`,
			wantArgs: []any{UserRoleAdmin},
		},
		{
			name:     "In",
			build:    func() *Select[User] { return Users.Where(Users.Role.In(UserRoleAdmin, UserRoleMember)) },
			wantSQL:  userCols + ` FROM "users" WHERE "role" IN ($1, $2)`,
			wantArgs: []any{UserRoleAdmin, UserRoleMember},
		},
		{
			name:    "In with no values is FALSE",
			build:   func() *Select[User] { return Users.Where(Users.Role.In()) },
			wantSQL: userCols + ` FROM "users" WHERE FALSE`,
		},
		{
			name:    "IsNull",
			build:   func() *Select[User] { return Users.Where(Users.Age.IsNull()) },
			wantSQL: userCols + ` FROM "users" WHERE "age" IS NULL`,
		},
		{
			name:    "IsNotNull",
			build:   func() *Select[User] { return Users.Where(Users.Age.IsNotNull()) },
			wantSQL: userCols + ` FROM "users" WHERE "age" IS NOT NULL`,
		},
		{
			name: "Lt Lte Gt Gte",
			build: func() *Select[User] {
				return Users.Where(Users.Age.Lt(1), Users.Age.Lte(2), Users.Age.Gt(3), Users.CreatedAt.Gte(ts))
			},
			wantSQL:  userCols + ` FROM "users" WHERE ("age" < $1 AND "age" <= $2 AND "age" > $3 AND "created_at" >= $4)`,
			wantArgs: []any{int32(1), int32(2), int32(3), ts},
		},
		{
			name:     "string column is ordered",
			build:    func() *Select[User] { return Users.Where(Users.Email.Gt("m")) },
			wantSQL:  userCols + ` FROM "users" WHERE "email" > $1`,
			wantArgs: []any{"m"},
		},
		{
			name:     "Like and ILike",
			build:    func() *Select[User] { return Users.Where(Users.Email.Like("a%"), Users.Email.ILike("%@X.IO")) },
			wantSQL:  userCols + ` FROM "users" WHERE ("email" LIKE $1 AND "email" ILIKE $2)`,
			wantArgs: []any{"a%", "%@X.IO"},
		},
		{
			name:     "Eq on array column",
			build:    func() *Select[User] { return Users.Where(Users.Tags.Eq([]string{"a", "b"})) },
			wantSQL:  userCols + ` FROM "users" WHERE "tags" = $1`,
			wantArgs: []any{[]string{"a", "b"}},
		},
		{
			name: "And Or Not nesting",
			build: func() *Select[User] {
				return Users.Where(Or(
					And(Users.Email.Like("%@x.io"), Users.Age.Gt(18)),
					Not(Or(Users.Role.Eq(UserRoleAdmin), Users.Age.IsNull())),
				))
			},
			wantSQL:  userCols + ` FROM "users" WHERE (("email" LIKE $1 AND "age" > $2) OR NOT (("role" = $3 OR "age" IS NULL)))`,
			wantArgs: []any{"%@x.io", int32(18), UserRoleAdmin},
		},
		{
			name: "nil conditions are skipped",
			build: func() *Select[User] {
				return Users.Where(nil, Users.Email.Eq("a"), And(nil, Users.Age.IsNull(), nil), Not(nil))
			},
			wantSQL:  userCols + ` FROM "users" WHERE ("email" = $1 AND "age" IS NULL)`,
			wantArgs: []any{"a"},
		},
		{
			name:    "only nil conditions add no WHERE",
			build:   func() *Select[User] { return Users.Where(nil, Not(nil)) },
			wantSQL: userCols + ` FROM "users"`,
		},
		{
			name:    "Or with one condition is unwrapped",
			build:   func() *Select[User] { return Users.Where(Or(nil, Users.Age.IsNull())) },
			wantSQL: userCols + ` FROM "users" WHERE "age" IS NULL`,
		},
		{
			name:    "empty And is TRUE",
			build:   func() *Select[User] { return Users.Where(And()) },
			wantSQL: userCols + ` FROM "users" WHERE TRUE`,
		},
		{
			name:    "And of only nils is TRUE",
			build:   func() *Select[User] { return Users.Where(And(nil, nil)) },
			wantSQL: userCols + ` FROM "users" WHERE TRUE`,
		},
		{
			name:    "empty Or is FALSE",
			build:   func() *Select[User] { return Users.Where(Or()) },
			wantSQL: userCols + ` FROM "users" WHERE FALSE`,
		},
		{
			name:    "Not of empty And",
			build:   func() *Select[User] { return Users.Where(Not(And())) },
			wantSQL: userCols + ` FROM "users" WHERE NOT (TRUE)`,
		},
		{
			name: "multiple Where calls are ANDed",
			build: func() *Select[User] {
				return Users.Where(Users.Email.Eq("a")).Where(Users.Age.Gt(1), Users.Role.Eq(UserRoleMember))
			},
			wantSQL:  userCols + ` FROM "users" WHERE ("email" = $1 AND "age" > $2 AND "role" = $3)`,
			wantArgs: []any{"a", int32(1), UserRoleMember},
		},
		{
			name: "OrderBy multiple and repeated",
			build: func() *Select[User] {
				return Users.OrderBy(Users.CreatedAt.Desc(), Users.Email.Asc()).OrderBy(Order{}, Users.ID.Asc())
			},
			wantSQL: userCols + ` FROM "users" ORDER BY "created_at" DESC, "email" ASC, "id" ASC`,
		},
		{
			name:     "Limit",
			build:    func() *Select[User] { return Users.Limit(10) },
			wantSQL:  userCols + ` FROM "users" LIMIT $1`,
			wantArgs: []any{int64(10)},
		},
		{
			name:     "Offset",
			build:    func() *Select[User] { return Users.Offset(5) },
			wantSQL:  userCols + ` FROM "users" OFFSET $1`,
			wantArgs: []any{int64(5)},
		},
		{
			name:     "later Limit replaces earlier",
			build:    func() *Select[User] { return Users.Limit(5).Limit(1) },
			wantSQL:  userCols + ` FROM "users" LIMIT $1`,
			wantArgs: []any{int64(1)},
		},
		{
			name: "placeholders follow render order",
			build: func() *Select[User] {
				return Users.Offset(20).Limit(10).OrderBy(Users.CreatedAt.Desc()).Where(Users.Email.Eq("a"))
			},
			wantSQL:  userCols + ` FROM "users" WHERE "email" = $1 ORDER BY "created_at" DESC LIMIT $2 OFFSET $3`,
			wantArgs: []any{"a", int64(10), int64(20)},
		},
		{
			name: "full query",
			build: func() *Select[User] {
				return Users.Where(Users.Email.Eq("a@b.c"), Users.Age.Gt(30)).OrderBy(Users.CreatedAt.Desc()).Limit(1)
			},
			wantSQL:  userCols + ` FROM "users" WHERE ("email" = $1 AND "age" > $2) ORDER BY "created_at" DESC LIMIT $3`,
			wantArgs: []any{"a@b.c", int32(30), int64(1)},
		},
		{
			name:     "schema-qualified table",
			build:    func() *Select[User] { return authUsers.Where(Users.Email.Eq("a")) },
			wantSQL:  `SELECT "id", "email" FROM "auth"."users" WHERE "email" = $1`,
			wantArgs: []any{"a"},
		},
		{
			name:     "identifiers with quotes",
			build:    func() *Select[User] { return weird.Where(weirdCol.Eq("x")).OrderBy(weirdCol.Desc()) },
			wantSQL:  `SELECT "i""d", "email" FROM "my""schema"."we""ird" WHERE "na""me" = $1 ORDER BY "na""me" DESC`,
			wantArgs: []any{"x"},
		},
		{
			name:    "table without columns selects star",
			build:   func() *Select[User] { return noCols.Limit(1).Offset(0).Where() },
			wantSQL: `SELECT * FROM "t" LIMIT $1 OFFSET $2`,
			wantArgs: []any{
				int64(1), int64(0),
			},
		},
		{
			name:    "Count without conditions",
			build:   func() *Select[User] { return Users.Where() },
			count:   true,
			wantSQL: `SELECT count(*) FROM "users"`,
		},
		{
			name: "Count ignores order limit offset",
			build: func() *Select[User] {
				return Users.Where(Users.Email.Like("%x"), Users.Age.IsNotNull()).OrderBy(Users.Email.Asc()).Limit(5).Offset(3)
			},
			count:    true,
			wantSQL:  `SELECT count(*) FROM "users" WHERE ("email" LIKE $1 AND "age" IS NOT NULL)`,
			wantArgs: []any{"%x"},
		},
		{
			name:     "Count on schema-qualified table",
			build:    func() *Select[User] { return authUsers.Where(Users.Email.Eq("a")) },
			count:    true,
			wantSQL:  `SELECT count(*) FROM "auth"."users" WHERE "email" = $1`,
			wantArgs: []any{"a"},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			s := tt.build()
			var gotSQL string
			var gotArgs []any
			if tt.count {
				gotSQL, gotArgs = s.countSQL()
			} else {
				gotSQL, gotArgs = s.toSQL()
			}
			if gotSQL != tt.wantSQL {
				t.Errorf("SQL\n got: %s\nwant: %s", gotSQL, tt.wantSQL)
			}
			assertArgs(t, gotArgs, tt.wantArgs)
		})
	}
}

func assertArgs(t *testing.T, got, want []any) {
	t.Helper()
	if len(got) == 0 && len(want) == 0 {
		return
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("args\n got: %#v\nwant: %#v", got, want)
	}
}

func TestSelectChainingIsIndependent(t *testing.T) {
	// Three Where calls leave spare capacity in a naively appended slice,
	// which is where shared-state bugs would show up.
	base := Users.Where(Users.Email.Like("%@x.io")).Where(Users.Age.IsNotNull()).Where(Users.Role.Eq(UserRoleMember)).
		OrderBy(Users.CreatedAt.Desc()).OrderBy(Users.Email.Asc()).OrderBy(Users.ID.Asc())

	const baseWhere = ` FROM "users" WHERE ("email" LIKE $1 AND "age" IS NOT NULL AND "role" = $2`
	const baseOrder = ` ORDER BY "created_at" DESC, "email" ASC, "id" ASC`

	a := base.Limit(1)
	b := base.Limit(2)
	c := base.Where(Users.Age.Gt(1)).OrderBy(Users.Age.Asc())
	d := base.Where(Users.Age.Lt(9)).OrderBy(Users.Age.Desc())
	e := base.Using(nil).Offset(4)

	tests := []struct {
		name     string
		s        *Select[User]
		wantSQL  string
		wantArgs []any
	}{
		{"base", base, userCols + baseWhere + `)` + baseOrder, []any{"%@x.io", UserRoleMember}},
		{"a", a, userCols + baseWhere + `)` + baseOrder + ` LIMIT $3`, []any{"%@x.io", UserRoleMember, int64(1)}},
		{"b", b, userCols + baseWhere + `)` + baseOrder + ` LIMIT $3`, []any{"%@x.io", UserRoleMember, int64(2)}},
		{"c", c, userCols + baseWhere + ` AND "age" > $3)` + baseOrder + `, "age" ASC`, []any{"%@x.io", UserRoleMember, int32(1)}},
		{"d", d, userCols + baseWhere + ` AND "age" < $3)` + baseOrder + `, "age" DESC`, []any{"%@x.io", UserRoleMember, int32(9)}},
		{"e", e, userCols + baseWhere + `)` + baseOrder + ` OFFSET $3`, []any{"%@x.io", UserRoleMember, int64(4)}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			gotSQL, gotArgs := tt.s.toSQL()
			if gotSQL != tt.wantSQL {
				t.Errorf("SQL\n got: %s\nwant: %s", gotSQL, tt.wantSQL)
			}
			assertArgs(t, gotArgs, tt.wantArgs)
		})
	}
}

func TestNewTableCopiesColumns(t *testing.T) {
	cols := []string{"id", "email"}
	tbl := NewTable[User]("", "users", cols...)
	cols[0] = "changed"
	got, _ := tbl.Where().toSQL()
	if want := `SELECT "id", "email" FROM "users"`; got != want {
		t.Errorf("got %s, want %s", got, want)
	}
}

func TestColumnFieldShadowsTableMethod(t *testing.T) {
	// Quotas.Limit is a column; the promoted query method is Quotas.Table.Limit.
	s := Quotas.Table.Limit(1).Where(Quotas.Limit.Gt(5)).OrderBy(Quotas.Limit.Desc())
	gotSQL, gotArgs := s.toSQL()
	wantSQL := `SELECT "id", "limit" FROM "quotas" WHERE "limit" > $1 ORDER BY "limit" DESC LIMIT $2`
	if gotSQL != wantSQL {
		t.Errorf("SQL\n got: %s\nwant: %s", gotSQL, wantSQL)
	}
	assertArgs(t, gotArgs, []any{int32(5), int64(1)})
}
