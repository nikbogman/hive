// runner is the entrypoint of a runner Stack: the container that runs Jobs
// from homelab-jobs. It feeds each Job to the Stack's worker process, one JSON
// line in and one out (internal/worker):
//
//	ENTRYPOINT ["runner", "--", "python", "worker.py"]
//
// HIVE_JOBS_URL and HIVE_JOBS_TOKEN come from the Stack's secrets.env.
package main

import (
	"context"
	"log"
	"os"
	"os/signal"
	"syscall"

	"github.com/nikbogman/homelab/internal/env"
	"github.com/nikbogman/homelab/internal/worker"
)

var version = "dev"

func main() {
	args := os.Args[1:]
	if len(args) > 0 && args[0] == "--" {
		args = args[1:]
	}
	if len(args) == 0 {
		log.Fatal(worker.ErrUsage)
	}
	log.Printf("runner %s: running %v", version, args)
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	b := worker.New(env.MustEnv("HIVE_JOBS_URL"), env.MustEnv("HIVE_JOBS_TOKEN"), args)
	if err := b.Run(ctx); err != nil {
		log.Fatal(err)
	}
}
