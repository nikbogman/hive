package compute

import (
	"github.com/nikbogman/homelab/internal/env"
	"github.com/nikbogman/homelab/internal/selfupdate"
)

// EnvConfig holds compute runtime configuration read from the process
// environment.
type EnvConfig struct {
	Host string
	Port string
	// StacksDir is the deploys clone compute syncs; empty turns the sync and
	// GET /routes off.
	StacksDir      string
	FirewallDropIn string
	// DiskPath is the disk GET /health reports usage for (the HDD).
	DiskPath string
	Update   selfupdate.Config
}

// ConfigFromEnv reads compute runtime configuration from the process
// environment. HOSTD_HOST/PORT default to their current production
// values.
func ConfigFromEnv() (EnvConfig, error) {
	return EnvConfig{
		Host:           env.EnvOr("COMPUTE_BIND", "127.0.0.1"),
		Port:           env.EnvOr("COMPUTE_PORT", "5000"),
		StacksDir:      env.EnvOr("STACKS_DIR", ""),
		FirewallDropIn: env.EnvOr("FIREWALL_DROPIN", "/etc/systemd/system/stack-firewall.service.d/ports.conf"),
		DiskPath:       env.EnvOr("COMPUTE_DISK", "/"),
		Update:         selfupdate.ConfigFromEnv(),
	}, nil
}
