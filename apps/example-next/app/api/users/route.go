package route

import (
	"net/http"
	"strconv"

	"example-next/dbgen"
	"example-next/internal/api"
)

// GET /api/users?role=editor&limit=20 lists users, oldest first.
func GET(w http.ResponseWriter, r *http.Request) {
	query := dbgen.Users.OrderBy(dbgen.Users.CreatedAt.Asc(), dbgen.Users.Email.Asc())

	if role := r.URL.Query().Get("role"); role != "" {
		if !dbgen.UserRole(role).Valid() {
			api.Error(w, http.StatusBadRequest, "unknown role")
			return
		}
		query = query.Where(dbgen.Users.Role.Eq(dbgen.UserRole(role)))
	}

	limit := 50
	if raw := r.URL.Query().Get("limit"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 1 || n > 100 {
			api.Error(w, http.StatusBadRequest, "limit must be between 1 and 100")
			return
		}
		limit = n
	}

	users, err := query.Limit(limit).All(r.Context())
	if err != nil {
		api.ServerError(w, err)
		return
	}
	api.JSON(w, http.StatusOK, users)
}
