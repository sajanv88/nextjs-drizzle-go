package dbgen

// Integration test for code generated from the all-types, pg-schema and
// casing fixture schemas. test/integration/generated.test.ts copies it into
// the generated package next to testdata/schema.json, which holds the
// drizzle-kit statements that create (and drop) the schema's objects, and
// runs it with DATABASE_URL set.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"os"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
)

type schemaStatements struct {
	Drop   []string `json:"drop"`
	Create []string `json:"create"`
}

func TestMain(m *testing.M) {
	if os.Getenv("DATABASE_URL") == "" {
		fmt.Fprintln(os.Stderr, "DATABASE_URL is not set")
		os.Exit(1)
	}
	raw, err := os.ReadFile("testdata/schema.json")
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	var stmts schemaStatements
	if err := json.Unmarshal(raw, &stmts); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	ctx := context.Background()
	if err := execAll(ctx, stmts.Drop, stmts.Create); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	code := m.Run()
	if err := execAll(ctx, stmts.Drop); err != nil {
		fmt.Fprintln(os.Stderr, err)
		code = 1
	}
	os.Exit(code)
}

// execAll runs statements on a connection of its own: the pool's
// connections must be opened after the enum types exist, so that LoadTypes
// finds them.
func execAll(ctx context.Context, groups ...[]string) error {
	conn, err := pgx.Connect(ctx, os.Getenv("DATABASE_URL"))
	if err != nil {
		return err
	}
	defer conn.Close(ctx)
	for _, group := range groups {
		for _, s := range group {
			if _, err := conn.Exec(ctx, s); err != nil {
				return fmt.Errorf("%s: %w", s, err)
			}
		}
	}
	return nil
}

func mustExec(t *testing.T, sql string, args ...any) {
	t.Helper()
	p, err := Pool(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := p.Exec(context.Background(), sql, args...); err != nil {
		t.Fatalf("%s: %v", sql, err)
	}
}

func ptr[T any](v T) *T { return &v }

// insertAllType inserts row with every column given explicitly, through pgx
// parameters, in the order of the generated table's column list.
func insertAllType(t *testing.T, row AllType) {
	t.Helper()
	cols := AllTypes.Table.columns
	v := reflect.ValueOf(row)
	if v.NumField() != len(cols) {
		t.Fatalf("AllType has %d fields, table has %d columns", v.NumField(), len(cols))
	}
	names := make([]string, len(cols))
	params := make([]string, len(cols))
	args := make([]any, len(cols))
	for i, c := range cols {
		if tag := v.Type().Field(i).Tag.Get("db"); tag != c {
			t.Fatalf("field %d has db tag %q, column is %q", i, tag, c)
		}
		names[i] = quoteIdent(c)
		params[i] = fmt.Sprintf("$%d", i+1)
		args[i] = v.Field(i).Interface()
	}
	mustExec(t, `INSERT INTO all_types (`+strings.Join(names, ", ")+`) VALUES (`+strings.Join(params, ", ")+`)`, args...)
}

var timeType = reflect.TypeFor[time.Time]()

// assertFields compares every field of got and want: times with Equal, the
// rest with reflect.DeepEqual (so nil and empty slices differ).
func assertFields[T any](t *testing.T, got, want T) {
	t.Helper()
	g, w := reflect.ValueOf(got), reflect.ValueOf(want)
	for i := range g.NumField() {
		name := g.Type().Field(i).Name
		gf, wf := g.Field(i), w.Field(i)
		switch {
		case gf.Type() == timeType:
			if !gf.Interface().(time.Time).Equal(wf.Interface().(time.Time)) {
				t.Errorf("%s = %v, want %v", name, gf.Interface(), wf.Interface())
			}
		case gf.Type() == reflect.PointerTo(timeType):
			gt, wt := gf.Interface().(*time.Time), wf.Interface().(*time.Time)
			if (gt == nil) != (wt == nil) || (gt != nil && !gt.Equal(*wt)) {
				t.Errorf("%s = %v, want %v", name, gt, wt)
			}
		default:
			if !reflect.DeepEqual(gf.Interface(), wf.Interface()) {
				t.Errorf("%s = %#v, want %#v", name, gf.Interface(), wf.Interface())
			}
		}
	}
}

const (
	fullID  = "00000000-0000-4000-8000-000000000001"
	nullsID = "00000000-0000-4000-8000-000000000002"
	emptyID = "00000000-0000-4000-8000-000000000003"
)

var (
	cest     = time.FixedZone("CEST", 2*60*60)
	wallTime = time.Date(2026, 3, 4, 5, 6, 7, 987654000, time.UTC)
	instant  = time.Date(2026, 3, 4, 5, 6, 7, 987654000, cest)
	day      = time.Date(2026, 2, 28, 0, 0, 0, 0, time.UTC)
)

// fullRow sets every column, nullable ones included.
func fullRow() AllType {
	return AllType{
		Text:                "full",
		Varchar:             "varchar ünïcode",
		Char:                "ab",
		UUID:                fullID,
		Smallint:            math.MinInt16,
		Smallserial:         math.MaxInt16,
		Integer:             math.MinInt32,
		Serial:              math.MaxInt32,
		BigintNumber:        1<<53 - 1,
		BigintBig:           math.MaxInt64,
		Bigserial:           math.MaxInt64,
		Real:                1.5,
		Double:              math.Pi,
		Numeric:             "12345678.90",
		NumericNumber:       "-0.000123",
		Decimal:             "98765432109876543210.0123456789",
		Boolean:             true,
		Timestamp:           wallTime,
		TimestampPrecise:    wallTime,
		Timestamptz:         instant,
		TimestamptzPrecise:  instant,
		TimestampString:     wallTime,
		Date:                day,
		DateString:          day.AddDate(0, 0, 1),
		JSON:                json.RawMessage(`{"b": 1, "a": [true, null]}`),
		Jsonb:               json.RawMessage(`{"b": 1, "a": [true, null]}`),
		Bytea:               []byte{0, 1, 2, 0xfe, 0xff},
		Mood:                MoodInBetween,
		NullableText:        ptr("maybe"),
		NullableInteger:     ptr(int32(-1)),
		NullableTimestamptz: ptr(instant),
		NullableMood:        ptr(MoodSad),
		Tags:                []string{"a", "b,c", `quote"d`, "", "NULL"},
		Scores:              []int32{1, -2, 3},
		Moods:               []Mood{MoodHappy, MoodInBetween},
		Matrix:              [][]string{{"a", "b"}, {"c", "d"}},
	}
}

// nullsRow leaves every nullable column NULL.
func nullsRow() AllType {
	return AllType{
		Text:               "nulls",
		Varchar:            "",
		Char:               "zz",
		UUID:               nullsID,
		Smallint:           0,
		Smallserial:        1,
		Integer:            0,
		Serial:             1,
		BigintNumber:       0,
		BigintBig:          math.MinInt64,
		Bigserial:          1,
		Real:               -0.25,
		Double:             0,
		Numeric:            "0.50",
		NumericNumber:      "0",
		Decimal:            "1",
		Boolean:            false,
		Timestamp:          time.Date(1999, 12, 31, 23, 59, 59, 0, time.UTC),
		TimestampPrecise:   time.Date(1999, 12, 31, 23, 59, 59, 0, time.UTC),
		Timestamptz:        time.Date(1999, 12, 31, 23, 59, 59, 0, time.UTC),
		TimestamptzPrecise: time.Date(1999, 12, 31, 23, 59, 59, 0, time.UTC),
		TimestampString:    time.Date(1999, 12, 31, 23, 59, 59, 0, time.UTC),
		Date:               time.Date(1999, 12, 31, 0, 0, 0, 0, time.UTC),
		DateString:         time.Date(1999, 12, 31, 0, 0, 0, 0, time.UTC),
		JSON:               json.RawMessage(`null`),
		Jsonb:              json.RawMessage(`[]`),
		Bytea:              []byte{},
		Mood:               MoodHappy,
		Tags:               []string{},
	}
}

// emptyRow has empty (not NULL) arrays.
func emptyRow() AllType {
	r := nullsRow()
	r.Text = "empty"
	r.UUID = emptyID
	r.Smallserial, r.Serial, r.Bigserial = 2, 2, 2
	r.Mood = MoodSad
	r.NullableText = ptr("")
	r.Tags = []string{}
	r.Scores = []int32{}
	r.Moods = []Mood{}
	r.Matrix = [][]string{}
	return r
}

// seedAllTypes recreates the three all_types rows.
func seedAllTypes(t *testing.T) {
	t.Helper()
	mustExec(t, `DELETE FROM all_types`)
	for _, row := range []AllType{fullRow(), nullsRow(), emptyRow()} {
		insertAllType(t, row)
	}
}

func TestAllTypesRoundTrip(t *testing.T) {
	seedAllTypes(t)
	ctx := context.Background()

	full := fullRow()
	// timestamp(3) columns round to milliseconds; jsonb is normalised.
	full.TimestampPrecise = time.Date(2026, 3, 4, 5, 6, 7, 988000000, time.UTC)
	full.Jsonb = json.RawMessage(`{"a": [true, null], "b": 1}`)

	tests := []struct {
		name string
		id   string
		want AllType
	}{
		{"every column set", fullID, full},
		{"nullable columns NULL", nullsID, nullsRow()},
		{"empty arrays", emptyID, emptyRow()},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := AllTypes.Where(AllTypes.UUID.Eq(tt.id)).One(ctx)
			if err != nil {
				t.Fatal(err)
			}
			assertFields(t, got, tt.want)
		})
	}

	t.Run("NULLs scan as nil", func(t *testing.T) {
		got, err := AllTypes.Where(AllTypes.UUID.Eq(nullsID)).One(ctx)
		if err != nil {
			t.Fatal(err)
		}
		if got.NullableText != nil || got.NullableInteger != nil || got.NullableTimestamptz != nil ||
			got.NullableMood != nil || got.Scores != nil || got.Moods != nil || got.Matrix != nil {
			t.Errorf("got %+v, want nil nullable fields", got)
		}
		if got.Tags == nil || got.Bytea == nil {
			t.Errorf("Tags = %#v, Bytea = %#v; want empty, non-nil", got.Tags, got.Bytea)
		}
	})
}

// TestAllTypesStoredText checks what Postgres stored, independently of how
// pgx scans it back, so encode and decode bugs cannot cancel out.
func TestAllTypesStoredText(t *testing.T) {
	seedAllTypes(t)
	ctx := context.Background()
	tests := []struct {
		expr string
		want string
	}{
		{`"char"`, "ab"},
		{`"smallint"`, "-32768"},
		{`"bigintBig"`, "9223372036854775807"},
		{`"real"`, "1.5"},
		{`"numeric"`, "12345678.90"},
		{`"numericNumber"`, "-0.000123"},
		{`"decimal"`, "98765432109876543210.0123456789"},
		{`"timestamp"`, "2026-03-04 05:06:07.987654"},
		{`"timestampPrecise"`, "2026-03-04 05:06:07.988"},
		{`"timestamptz" AT TIME ZONE 'UTC'`, "2026-03-04 03:06:07.987654"},
		{`"timestamptzPrecise" AT TIME ZONE 'UTC'`, "2026-03-04 03:06:07.987654"},
		{`"date"`, "2026-02-28"},
		{`"dateString"`, "2026-03-01"},
		{`"json"`, `{"b": 1, "a": [true, null]}`},
		{`"jsonb"`, `{"a": [true, null], "b": 1}`},
		{`"bytea"`, `\x000102feff`},
		{`"mood"`, "in-between"},
		{`"tags"`, `{a,"b,c","quote\"d","","NULL"}`},
		{`"scores"`, "{1,-2,3}"},
		{`"moods"`, "{happy,in-between}"},
		{`"matrix"`, "{{a,b},{c,d}}"},
		{`pg_typeof("moods")`, "mood[]"},
		{`array_ndims("matrix")`, "2"},
	}
	for _, tt := range tests {
		t.Run(tt.expr, func(t *testing.T) {
			got, err := QueryOne[struct {
				V string `db:"v"`
			}](ctx, `SELECT (`+tt.expr+`)::text AS v FROM all_types WHERE uuid = $1`, fullID)
			if err != nil {
				t.Fatal(err)
			}
			if got.V != tt.want {
				t.Errorf("got %q, want %q", got.V, tt.want)
			}
		})
	}
}

func texts(rows []AllType) []string {
	out := make([]string, len(rows))
	for i, r := range rows {
		out[i] = r.Text
	}
	return out
}

func TestAllTypesBuilder(t *testing.T) {
	seedAllTypes(t)
	ctx := context.Background()
	byText := AllTypes.Text.Asc()

	tests := []struct {
		name string
		run  func() ([]AllType, error)
		want []string
	}{
		{"All ordered", func() ([]AllType, error) { return AllTypes.OrderBy(byText).All(ctx) }, []string{"empty", "full", "nulls"}},
		{"Desc", func() ([]AllType, error) { return AllTypes.OrderBy(AllTypes.Serial.Desc()).All(ctx) }, []string{"full", "empty", "nulls"}},
		{"Eq on text", func() ([]AllType, error) { return AllTypes.Where(AllTypes.Text.Eq("full")).All(ctx) }, []string{"full"}},
		{"Ne on bool", func() ([]AllType, error) { return AllTypes.Where(AllTypes.Boolean.Ne(true)).OrderBy(byText).All(ctx) }, []string{"empty", "nulls"}},
		{"Eq on varchar", func() ([]AllType, error) { return AllTypes.Where(AllTypes.Varchar.Eq("varchar ünïcode")).All(ctx) }, []string{"full"}},
		{"Eq on char", func() ([]AllType, error) { return AllTypes.Where(AllTypes.Char.Eq("ab")).All(ctx) }, []string{"full"}},
		{"In on uuid", func() ([]AllType, error) {
			return AllTypes.Where(AllTypes.UUID.In(fullID, emptyID)).OrderBy(byText).All(ctx)
		}, []string{"empty", "full"}},
		{"In on enum", func() ([]AllType, error) {
			return AllTypes.Where(AllTypes.Mood.In(MoodHappy, MoodInBetween)).OrderBy(byText).All(ctx)
		}, []string{"full", "nulls"}},
		{"In on nullable enum", func() ([]AllType, error) { return AllTypes.Where(AllTypes.NullableMood.In(MoodSad)).All(ctx) }, []string{"full"}},
		{"empty In", func() ([]AllType, error) { return AllTypes.Where(AllTypes.Integer.In()).All(ctx) }, []string{}},
		{"IsNull", func() ([]AllType, error) { return AllTypes.Where(AllTypes.NullableText.IsNull()).All(ctx) }, []string{"nulls"}},
		{"IsNull on array", func() ([]AllType, error) { return AllTypes.Where(AllTypes.Scores.IsNull()).All(ctx) }, []string{"nulls"}},
		{"IsNotNull on enum", func() ([]AllType, error) { return AllTypes.Where(AllTypes.NullableMood.IsNotNull()).All(ctx) }, []string{"full"}},
		{"Like", func() ([]AllType, error) { return AllTypes.Where(AllTypes.Text.Like("%ul%")).OrderBy(byText).All(ctx) }, []string{"full", "nulls"}},
		{"ILike", func() ([]AllType, error) { return AllTypes.Where(AllTypes.Varchar.ILike("VARCHAR%")).All(ctx) }, []string{"full"}},
		{"Gt on smallint", func() ([]AllType, error) { return AllTypes.Where(AllTypes.Smallint.Gt(-1)).OrderBy(byText).All(ctx) }, []string{"empty", "nulls"}},
		{"Lt on bigint", func() ([]AllType, error) { return AllTypes.Where(AllTypes.BigintBig.Lt(0)).OrderBy(byText).All(ctx) }, []string{"empty", "nulls"}},
		{"Gte on real", func() ([]AllType, error) { return AllTypes.Where(AllTypes.Real.Gte(1.5)).All(ctx) }, []string{"full"}},
		{"Lte on double", func() ([]AllType, error) { return AllTypes.Where(AllTypes.Double.Lte(3)).OrderBy(byText).All(ctx) }, []string{"empty", "nulls"}},
		{"Gt on numeric", func() ([]AllType, error) { return AllTypes.Where(AllTypes.Numeric.Gt("1.5")).All(ctx) }, []string{"full"}},
		{"Gt on timestamp", func() ([]AllType, error) { return AllTypes.Where(AllTypes.Timestamp.Gt(day)).All(ctx) }, []string{"full"}},
		{"Lt on timestamptz", func() ([]AllType, error) {
			return AllTypes.Where(AllTypes.Timestamptz.Lt(instant)).OrderBy(byText).All(ctx)
		}, []string{"empty", "nulls"}},
		{"Eq on timestamptz in another zone", func() ([]AllType, error) {
			return AllTypes.Where(AllTypes.NullableTimestamptz.Eq(instant.UTC())).All(ctx)
		}, []string{"full"}},
		{"Gte on date", func() ([]AllType, error) { return AllTypes.Where(AllTypes.Date.Gte(day)).All(ctx) }, []string{"full"}},
		{"Eq on bytea", func() ([]AllType, error) {
			return AllTypes.Where(AllTypes.Bytea.Eq([]byte{0, 1, 2, 0xfe, 0xff})).All(ctx)
		}, []string{"full"}},
		{"Eq on jsonb", func() ([]AllType, error) {
			return AllTypes.Where(AllTypes.Jsonb.Eq(json.RawMessage(`{"a":[true,null],"b":1}`))).All(ctx)
		}, []string{"full"}},
		{"Eq on text array", func() ([]AllType, error) {
			return AllTypes.Where(AllTypes.Tags.Eq([]string{"a", "b,c", `quote"d`, "", "NULL"})).All(ctx)
		}, []string{"full"}},
		{"Eq on int array", func() ([]AllType, error) { return AllTypes.Where(AllTypes.Scores.Eq([]int32{})).All(ctx) }, []string{"empty"}},
		{"Eq on enum array", func() ([]AllType, error) {
			return AllTypes.Where(AllTypes.Moods.Eq([]Mood{MoodHappy, MoodInBetween})).All(ctx)
		}, []string{"full"}},
		{"Eq on 2-dim array", func() ([]AllType, error) {
			return AllTypes.Where(AllTypes.Matrix.Eq([][]string{{"a", "b"}, {"c", "d"}})).All(ctx)
		}, []string{"full"}},
		{"Or", func() ([]AllType, error) {
			return AllTypes.Where(Or(AllTypes.Mood.Eq(MoodSad), AllTypes.NullableInteger.Lt(0))).OrderBy(byText).All(ctx)
		}, []string{"empty", "full"}},
		{"Not and And", func() ([]AllType, error) {
			return AllTypes.Where(Not(And(AllTypes.Boolean.Eq(false), AllTypes.Mood.Eq(MoodHappy)))).OrderBy(byText).All(ctx)
		}, []string{"empty", "full"}},
		{"multiple orders", func() ([]AllType, error) {
			return AllTypes.OrderBy(AllTypes.Boolean.Asc(), AllTypes.Text.Desc()).All(ctx)
		}, []string{"nulls", "empty", "full"}},
		{"Limit", func() ([]AllType, error) { return AllTypes.OrderBy(byText).Limit(2).All(ctx) }, []string{"empty", "full"}},
		{"Limit and Offset", func() ([]AllType, error) { return AllTypes.OrderBy(byText).Limit(1).Offset(1).All(ctx) }, []string{"full"}},
		{"Offset past the end", func() ([]AllType, error) { return AllTypes.OrderBy(byText).Offset(3).All(ctx) }, []string{}},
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
			if g := texts(got); !reflect.DeepEqual(g, tt.want) {
				t.Errorf("got %q, want %q", g, tt.want)
			}
		})
	}

	t.Run("One", func(t *testing.T) {
		got, err := AllTypes.OrderBy(byText).Offset(2).One(ctx)
		if err != nil {
			t.Fatal(err)
		}
		if got.Text != "nulls" {
			t.Errorf("got %q, want nulls", got.Text)
		}
	})

	t.Run("One with no match is ErrNoRows", func(t *testing.T) {
		_, err := AllTypes.Where(AllTypes.Text.Eq("missing")).One(ctx)
		if !errors.Is(err, ErrNoRows) || !errors.Is(err, pgx.ErrNoRows) {
			t.Fatalf("err = %v, want ErrNoRows", err)
		}
	})

	counts := []struct {
		name string
		run  func() (int64, error)
		want int64
	}{
		{"Count", func() (int64, error) { return AllTypes.Count(ctx) }, 3},
		{"Count with conditions", func() (int64, error) { return AllTypes.Where(AllTypes.Moods.IsNotNull()).Count(ctx) }, 2},
		{"Count ignores order and limit", func() (int64, error) {
			return AllTypes.Where(AllTypes.Mood.Ne(MoodInBetween)).OrderBy(byText).Limit(1).Count(ctx)
		}, 2},
		{"Count with no match", func() (int64, error) { return AllTypes.Where(AllTypes.Integer.Gt(0)).Count(ctx) }, 0},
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
}

func TestColumnDefaults(t *testing.T) {
	ctx := context.Background()
	mustExec(t, `DELETE FROM all_types`)
	mustExec(t, `INSERT INTO all_types ("text", "varchar", "char", "smallint", "integer", "bigintNumber", "bigintBig",
		"real", "double", "numeric", "numericNumber", "decimal", "boolean", "timestamp", "timestampPrecise",
		"timestamptz", "timestamptzPrecise", "timestampString", "date", "dateString", "json", "jsonb", "bytea",
		"mood", "tags")
		VALUES ('defaults', 'v', 'c', 1, 2, 3, 4, 5, 6, 7, 8, 9, true, now(), now(), now(), now(), now(),
		current_date, current_date, '{}', '{}', '\x00', 'happy', '{}')`)

	got, err := AllTypes.Where(AllTypes.Text.Eq("defaults")).One(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(got.UUID) != 36 {
		t.Errorf("UUID = %q, want a gen_random_uuid() value", got.UUID)
	}
	if got.Smallserial < 1 || got.Serial < 1 || got.Bigserial < 1 {
		t.Errorf("serials = %d, %d, %d; want sequence values", got.Smallserial, got.Serial, got.Bigserial)
	}
	if got.Char != "c " {
		t.Errorf("Char = %q, want blank-padded %q", got.Char, "c ")
	}
	if got.Numeric != "7.00" {
		t.Errorf("Numeric = %q, want 7.00", got.Numeric)
	}
}

func TestSchemaQualifiedTable(t *testing.T) {
	ctx := context.Background()
	mustExec(t, `DELETE FROM auth.sessions`)
	seed := []Session{
		{ID: "10000000-0000-4000-8000-000000000001", UserID: 1, Kind: SessionKindWeb, Note: ptr("first")},
		{ID: "10000000-0000-4000-8000-000000000002", UserID: 1, Kind: SessionKindAPI},
		{ID: "10000000-0000-4000-8000-000000000003", UserID: 2, Kind: SessionKindAPI, Note: ptr("third")},
	}
	for _, s := range seed {
		mustExec(t, `INSERT INTO auth.sessions (id, user_id, kind, note) VALUES ($1, $2, $3, $4)`, s.ID, s.UserID, s.Kind, s.Note)
	}
	byID := Sessions.ID.Asc()

	tests := []struct {
		name string
		run  func() ([]Session, error)
		want []Session
	}{
		{"All", func() ([]Session, error) { return Sessions.OrderBy(byID).All(ctx) }, seed},
		{"Eq on schema enum", func() ([]Session, error) {
			return Sessions.Where(Sessions.Kind.Eq(SessionKindAPI)).OrderBy(byID).All(ctx)
		}, seed[1:]},
		{"In on schema enum", func() ([]Session, error) {
			return Sessions.Where(Sessions.Kind.In(SessionKindWeb, SessionKindAPI)).OrderBy(byID).All(ctx)
		}, seed},
		{"IsNull", func() ([]Session, error) { return Sessions.Where(Sessions.Note.IsNull()).All(ctx) }, seed[1:2]},
		{"Like and Gt", func() ([]Session, error) {
			return Sessions.Where(Sessions.Note.Like("%ir%"), Sessions.UserID.Gt(1)).All(ctx)
		}, seed[2:]},
		{"Or with Desc and Limit", func() ([]Session, error) {
			return Sessions.Where(Or(Sessions.UserID.Eq(2), Sessions.Kind.Eq(SessionKindWeb))).OrderBy(Sessions.ID.Desc()).Limit(1).All(ctx)
		}, seed[2:]},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := tt.run()
			if err != nil {
				t.Fatal(err)
			}
			if !reflect.DeepEqual(got, tt.want) {
				t.Errorf("got %+v, want %+v", got, tt.want)
			}
		})
	}

	t.Run("Count", func(t *testing.T) {
		n, err := Sessions.Where(Sessions.UserID.Eq(1)).Count(ctx)
		if err != nil || n != 2 {
			t.Fatalf("Count = %d, %v; want 2", n, err)
		}
	})

	t.Run("One with no match is ErrNoRows", func(t *testing.T) {
		if _, err := Sessions.Where(Sessions.UserID.Eq(99)).One(ctx); !errors.Is(err, ErrNoRows) {
			t.Fatalf("err = %v, want ErrNoRows", err)
		}
	})

	t.Run("invalid enum label is rejected by Postgres", func(t *testing.T) {
		if _, err := Sessions.Where(Sessions.Kind.Eq(SessionKind("cli"))).All(ctx); err == nil {
			t.Fatal("want error for invalid enum label")
		}
	})
}

func TestCasedColumns(t *testing.T) {
	ctx := context.Background()
	mustExec(t, `DELETE FROM snake_users`)
	mustExec(t, `DELETE FROM camel_users`)
	mustExec(t, `DELETE FROM plain_users`)
	mustExec(t, `INSERT INTO snake_users (user_id, first_name, "Explicit_Col") VALUES (1, 'Ada', 'x'), (2, 'Bob', NULL)`)
	mustExec(t, `INSERT INTO camel_users ("userId", "lastName") VALUES (1, 'Lovelace'), (2, NULL)`)
	mustExec(t, `INSERT INTO plain_users ("displayName") VALUES ('Plain'), (NULL)`)

	t.Run("snake_case", func(t *testing.T) {
		tests := []struct {
			name string
			run  func() ([]SnakeUser, error)
			want []SnakeUser
		}{
			{"All", func() ([]SnakeUser, error) { return SnakeUsers.OrderBy(SnakeUsers.UserID.Asc()).All(ctx) },
				[]SnakeUser{{UserID: 1, FirstName: "Ada", ExplicitName: ptr("x")}, {UserID: 2, FirstName: "Bob"}}},
			{"Eq on snake-cased key", func() ([]SnakeUser, error) { return SnakeUsers.Where(SnakeUsers.FirstName.Eq("Bob")).All(ctx) },
				[]SnakeUser{{UserID: 2, FirstName: "Bob"}}},
			{"IsNotNull on explicit name", func() ([]SnakeUser, error) {
				return SnakeUsers.Where(SnakeUsers.ExplicitName.IsNotNull()).All(ctx)
			}, []SnakeUser{{UserID: 1, FirstName: "Ada", ExplicitName: ptr("x")}}},
		}
		for _, tt := range tests {
			t.Run(tt.name, func(t *testing.T) {
				got, err := tt.run()
				if err != nil {
					t.Fatal(err)
				}
				if !reflect.DeepEqual(got, tt.want) {
					t.Errorf("got %+v, want %+v", got, tt.want)
				}
			})
		}
	})

	t.Run("camelCase", func(t *testing.T) {
		tests := []struct {
			name string
			run  func() ([]CamelUser, error)
			want []CamelUser
		}{
			{"All", func() ([]CamelUser, error) { return CamelUsers.OrderBy(CamelUsers.UserID.Desc()).All(ctx) },
				[]CamelUser{{UserID: 2}, {UserID: 1, LastName: ptr("Lovelace")}}},
			{"Like on camel-cased key", func() ([]CamelUser, error) { return CamelUsers.Where(CamelUsers.LastName.Like("Love%")).All(ctx) },
				[]CamelUser{{UserID: 1, LastName: ptr("Lovelace")}}},
		}
		for _, tt := range tests {
			t.Run(tt.name, func(t *testing.T) {
				got, err := tt.run()
				if err != nil {
					t.Fatal(err)
				}
				if !reflect.DeepEqual(got, tt.want) {
					t.Errorf("got %+v, want %+v", got, tt.want)
				}
			})
		}
	})

	t.Run("no casing", func(t *testing.T) {
		got, err := PlainUsers.Where(PlainUsers.DisplayName.IsNull()).All(ctx)
		if err != nil {
			t.Fatal(err)
		}
		if !reflect.DeepEqual(got, []PlainUser{{}}) {
			t.Errorf("got %+v", got)
		}
		n, err := PlainUsers.Count(ctx)
		if err != nil || n != 2 {
			t.Fatalf("Count = %d, %v; want 2", n, err)
		}
	})
}

func TestRawQueries(t *testing.T) {
	seedAllTypes(t)
	ctx := context.Background()

	type moodCount struct {
		Mood Mood  `db:"mood"`
		N    int64 `db:"n"`
	}
	type moodList struct {
		Moods []Mood `db:"moods"`
	}

	t.Run("Query SELECT * into the row struct", func(t *testing.T) {
		got, err := Query[AllType](ctx, `SELECT * FROM all_types WHERE "integer" <= $1 ORDER BY "text"`, int32(0))
		if err != nil {
			t.Fatal(err)
		}
		if g, want := texts(got), []string{"empty", "full", "nulls"}; !reflect.DeepEqual(g, want) {
			t.Errorf("got %q, want %q", g, want)
		}
		if !reflect.DeepEqual(got[1].Moods, []Mood{MoodHappy, MoodInBetween}) || !reflect.DeepEqual(got[1].Matrix, [][]string{{"a", "b"}, {"c", "d"}}) {
			t.Errorf("full row arrays: %#v %#v", got[1].Moods, got[1].Matrix)
		}
	})

	t.Run("Query into a custom struct with an enum", func(t *testing.T) {
		got, err := Query[moodCount](ctx, `SELECT mood, count(*) AS n FROM all_types GROUP BY mood ORDER BY mood`)
		if err != nil {
			t.Fatal(err)
		}
		want := []moodCount{{MoodHappy, 1}, {MoodSad, 1}, {MoodInBetween, 1}}
		if !reflect.DeepEqual(got, want) {
			t.Errorf("got %+v, want %+v", got, want)
		}
	})

	t.Run("Query with enum array argument", func(t *testing.T) {
		got, err := Query[moodList](ctx, `SELECT moods FROM all_types WHERE moods && $1 ORDER BY "text"`, []Mood{MoodInBetween})
		if err != nil {
			t.Fatal(err)
		}
		if want := []moodList{{[]Mood{MoodHappy, MoodInBetween}}}; !reflect.DeepEqual(got, want) {
			t.Errorf("got %+v, want %+v", got, want)
		}
	})

	t.Run("Query on a cased table", func(t *testing.T) {
		mustExec(t, `DELETE FROM snake_users`)
		mustExec(t, `INSERT INTO snake_users (user_id, first_name, "Explicit_Col") VALUES (7, 'Grace', NULL)`)
		got, err := Query[SnakeUser](ctx, `SELECT user_id, first_name, "Explicit_Col" FROM snake_users`)
		if err != nil {
			t.Fatal(err)
		}
		if want := []SnakeUser{{UserID: 7, FirstName: "Grace"}}; !reflect.DeepEqual(got, want) {
			t.Errorf("got %+v, want %+v", got, want)
		}
	})

	t.Run("QueryOne", func(t *testing.T) {
		got, err := QueryOne[AllType](ctx, `SELECT * FROM all_types WHERE uuid = $1`, nullsID)
		if err != nil {
			t.Fatal(err)
		}
		assertFields(t, got, nullsRow())
	})

	t.Run("QueryOne on a schema-qualified table", func(t *testing.T) {
		mustExec(t, `DELETE FROM auth.sessions`)
		mustExec(t, `INSERT INTO auth.sessions (id, user_id, kind) VALUES ('20000000-0000-4000-8000-000000000001', 5, 'api')`)
		got, err := QueryOne[Session](ctx, `SELECT id, user_id, kind, note FROM auth.sessions WHERE kind = $1`, SessionKindAPI)
		if err != nil {
			t.Fatal(err)
		}
		if want := (Session{ID: "20000000-0000-4000-8000-000000000001", UserID: 5, Kind: SessionKindAPI}); got != want {
			t.Errorf("got %+v, want %+v", got, want)
		}
	})

	t.Run("QueryOne with no rows is ErrNoRows", func(t *testing.T) {
		if _, err := QueryOne[AllType](ctx, `SELECT * FROM all_types WHERE false`); !errors.Is(err, ErrNoRows) {
			t.Fatalf("err = %v, want ErrNoRows", err)
		}
	})

	t.Run("Query with no rows returns an empty slice", func(t *testing.T) {
		got, err := Query[AllType](ctx, `SELECT * FROM all_types WHERE false`)
		if err != nil || got == nil || len(got) != 0 {
			t.Fatalf("got %#v, %v; want empty non-nil slice", got, err)
		}
	})
}
