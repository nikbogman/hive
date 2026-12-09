package main

import (
	"context"
	"log"
	"net"
	"net/http"
	"time"

	"github.com/nikbogman/homelab/internal/compute"
	"github.com/nikbogman/homelab/internal/eventlog"
	"github.com/nikbogman/homelab/internal/stacks"
)

// version is set at build time (-ldflags "-X main.version=..."): a release
// tag for release builds, which update themselves; anything else doesn't.
var version = "dev"

func main() {
	log.Printf("compute %s", version)
	cfg, err := compute.ConfigFromEnv()
	if err != nil {
		log.Fatal(err)
	}

	grafanaCfg := eventlog.MustGrafanaConfig()
	logger := eventlog.NewGrafanaCloudLogger(grafanaCfg.LokiURL, grafanaCfg.LokiUser, grafanaCfg.LokiAPIKey, "compute")

	suspender := compute.NewSystemSuspender()

	handler, err := compute.NewHandler(suspender, logger, cfg.Host)
	if err != nil {
		log.Fatal(err)
	}
	handler.DiskPath = cfg.DiskPath
	mux := http.NewServeMux()
	mux.Handle("/", handler)

	var sync *stacks.StackSync
	if cfg.StacksDir != "" {
		sync = stacks.New(cfg.StacksDir, cfg.FirewallDropIn, logger)
		mux.Handle("GET /routes", sync.RoutesHandler())
	}

	addr := net.JoinHostPort(cfg.Host, cfg.Port)
	log.Printf("compute listening on %s", addr)
	go func() { log.Fatal(http.ListenAndServe(addr, mux)) }()

	// One loop, so a sync and a binary swap never overlap. Returning exits
	// compute; systemd (Restart=always) starts the new binary.
	updater := cfg.Update.Updater("compute", version)
	reportSync, reportUpdate := eventlog.Once(logger, "stacks_sync_failed"), eventlog.Once(logger, "update_failed")
	ctx := context.Background()
	for {
		if sync != nil {
			reportSync(sync.Sync(ctx))
		}
		if updater != nil {
			tag, updated, err := updater.Update(ctx)
			reportUpdate(err)
			if updated {
				logger.SendEvent("binary_updated", "succeeded", nil, map[string]any{"from": version, "to": tag})
				log.Print("restarting for an update")
				return
			}
		}
		time.Sleep(cfg.Update.Every)
	}
}
