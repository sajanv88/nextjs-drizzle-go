package route

import (
	"errors"
	"net/http"
	"regexp"

	"example-next/dbgen"
	"example-next/internal/api"
)

var uuidPattern = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)

type userResponse struct {
	dbgen.User
	PostCount      int64        `json:"postCount"`
	PublishedPosts []dbgen.Post `json:"publishedPosts"`
}

// GET /api/users/{id} returns one user with their published posts.
func GET(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !uuidPattern.MatchString(id) {
		api.Error(w, http.StatusNotFound, "user not found")
		return
	}
	ctx := r.Context()

	user, err := dbgen.Users.Where(dbgen.Users.ID.Eq(id)).One(ctx)
	if errors.Is(err, dbgen.ErrNoRows) {
		api.Error(w, http.StatusNotFound, "user not found")
		return
	}
	if err != nil {
		api.ServerError(w, err)
		return
	}

	byAuthor := dbgen.Posts.AuthorID.Eq(id)
	count, err := dbgen.Posts.Where(byAuthor).Count(ctx)
	if err != nil {
		api.ServerError(w, err)
		return
	}
	published, err := dbgen.Posts.
		Where(byAuthor, dbgen.Posts.PublishedAt.IsNotNull()).
		OrderBy(dbgen.Posts.PublishedAt.Desc()).
		All(ctx)
	if err != nil {
		api.ServerError(w, err)
		return
	}

	api.JSON(w, http.StatusOK, userResponse{User: user, PostCount: count, PublishedPosts: published})
}
