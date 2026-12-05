// Package api holds small HTTP helpers shared by the example's route.go handlers.
package api

import (
	"encoding/json"
	"log"
	"net/http"
)

// JSON writes v as a JSON response with the given status code.
func JSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(v); err != nil {
		log.Printf("api: encode response: %v", err)
	}
}

// Error writes {"error": message} with the given status code.
func Error(w http.ResponseWriter, status int, message string) {
	JSON(w, status, map[string]string{"error": message})
}

// ServerError logs err and writes a generic 500 response.
func ServerError(w http.ResponseWriter, err error) {
	log.Printf("api: %v", err)
	Error(w, http.StatusInternalServerError, "internal error")
}
