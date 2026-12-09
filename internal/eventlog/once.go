package eventlog

import (
	"errors"
	"log"

	"github.com/nikbogman/homelab/internal/selfupdate"
)

// Once returns a reporter that sends each distinct error once as eventType,
// not every poll: a GitHub outage would otherwise log every few minutes. nil
// resets it. A local build's "no self-update" goes to the journal, not Loki.
func Once(logger *GrafanaCloudLogger, eventType string) func(error) {
	var last string
	return func(err error) {
		if err == nil {
			last = ""
			return
		}
		if err.Error() == last {
			return
		}
		last = err.Error()
		if errors.Is(err, selfupdate.ErrLocalBuild) {
			log.Printf("self-update off: %v", err)
			return
		}
		logger.SendEvent(eventType, "failed", nil, map[string]any{"error": err.Error()})
	}
}
