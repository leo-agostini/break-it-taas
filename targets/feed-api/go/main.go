// Feed API, Go implementation. Contract and seed: ../SPEC.md.
package main

import (
	"log"
	"net/http"
	"os"
	"strconv"
	"time"
)

func itoa(n int) string { return strconv.Itoa(n) }

func main() {
	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}
	server := &http.Server{
		Addr:              ":" + port,
		Handler:           newRouter(NewStore()),
		ReadHeaderTimeout: 10 * time.Second,
	}
	log.Printf("feed-go listening on :%s", port)
	log.Fatal(server.ListenAndServe())
}
