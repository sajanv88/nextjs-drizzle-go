package dbgen

import "time"

// Hand-written equivalent of what the emitter generates for a Drizzle schema.

type User struct {
	ID        string    `db:"id" json:"id"`
	Email     string    `db:"email" json:"email"`
	Age       *int32    `db:"age" json:"age"`
	Role      UserRole  `db:"role" json:"role"`
	Tags      []string  `db:"tags" json:"tags"`
	CreatedAt time.Time `db:"created_at" json:"createdAt"`
}

type UserRole string

const (
	UserRoleAdmin  UserRole = "admin"
	UserRoleMember UserRole = "member"
)

type usersTable struct {
	Table[User]
	ID        StringColumn
	Email     StringColumn
	Age       OrderedColumn[int32]
	Role      Column[UserRole]
	Tags      Column[[]string]
	CreatedAt OrderedColumn[time.Time]
}

var Users = usersTable{
	Table:     NewTable[User]("", "users", "id", "email", "age", "role", "tags", "created_at"),
	ID:        NewStringColumn("id"),
	Email:     NewStringColumn("email"),
	Age:       NewOrderedColumn[int32]("age"),
	Role:      NewColumn[UserRole]("role"),
	Tags:      NewColumn[[]string]("tags"),
	CreatedAt: NewOrderedColumn[time.Time]("created_at"),
}

// Session lives in a non-public schema.
type Session struct {
	ID        string    `db:"id" json:"id"`
	UserID    string    `db:"user_id" json:"userId"`
	Token     string    `db:"token" json:"token"`
	ExpiresAt time.Time `db:"expires_at" json:"expiresAt"`
}

type sessionsTable struct {
	Table[Session]
	ID        StringColumn
	UserID    StringColumn
	Token     StringColumn
	ExpiresAt OrderedColumn[time.Time]
}

var Sessions = sessionsTable{
	Table:     NewTable[Session]("drizzle_go_auth", "sessions", "id", "user_id", "token", "expires_at"),
	ID:        NewStringColumn("id"),
	UserID:    NewStringColumn("user_id"),
	Token:     NewStringColumn("token"),
	ExpiresAt: NewOrderedColumn[time.Time]("expires_at"),
}

// Quota has a column named Limit, whose field shadows the promoted
// Table[Quota].Limit method. The method stays reachable as Quotas.Table.Limit.
type Quota struct {
	ID    string `db:"id" json:"id"`
	Limit int32  `db:"limit" json:"limit"`
}

type quotasTable struct {
	Table[Quota]
	ID    StringColumn
	Limit OrderedColumn[int32]
}

var Quotas = quotasTable{
	Table: NewTable[Quota]("", "quotas", "id", "limit"),
	ID:    NewStringColumn("id"),
	Limit: NewOrderedColumn[int32]("limit"),
}
