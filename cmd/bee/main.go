// bee runs a Stack's Jobs from hive-jobs through a worker process, one JSON
// line in and one out (internal/workers). It's the Stack container's entrypoint:
//
//	ENTRYPOINT ["bee", "--", "python", "worker.py"]
//
// HIVE_JOBS_URL and HIVE_JOBS_TOKEN come from the Stack's secrets.env.
package main

import (
	"context"
	"log"
	"os"
	"os/signal"
	"syscall"

	"github.com/nikbogman/hive/internal/workers"
	"github.com/nikbogman/hive/internal/env"
)

var version = "dev"

func main() {
	args := os.Args[1:]
	if len(args) > 0 && args[0] == "--" {
		args = args[1:]
	}
	if len(args) == 0 {
		log.Fatal(workers.ErrUsage)
	}
	log.Printf("bee %s: running %v", version, args)
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	b := workers.New(env.MustEnv("HIVE_JOBS_URL"), env.MustEnv("HIVE_JOBS_TOKEN"), args)
	if err := b.Run(ctx); err != nil {
		log.Fatal(err)
	}
}
