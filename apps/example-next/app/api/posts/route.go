package route

import (
	"net/http"
	"time"

	"example-next/dbgen"
	"example-next/internal/api"
)

// popularPost is a join result. dbgen.Query scans columns into fields by their db tag.
type popularPost struct {
	ID          int32     `db:"id" json:"id"`
	Title       string    `db:"title" json:"title"`
	Likes       int32     `db:"likes" json:"likes"`
	Tags        []string  `db:"tags" json:"tags"`
	PublishedAt time.Time `db:"published_at" json:"publishedAt"`
	Author      string    `db:"author" json:"author"`
}

// GET /api/posts lists published posts with their author, most liked first.
// Joins are outside the v1 builder, so this uses raw SQL with generated-style scanning.
func GET(w http.ResponseWriter, r *http.Request) {
	posts, err := dbgen.Query[popularPost](r.Context(), `
		SELECT p.id, p.title, p.likes, p.tags, p.published_at, u.display_name AS author
		FROM posts p
		JOIN users u ON u.id = p.author_id
		WHERE p.published_at IS NOT NULL
		ORDER BY p.likes DESC, p.id`)
	if err != nil {
		api.ServerError(w, err)
		return
	}
	api.JSON(w, http.StatusOK, posts)
}
