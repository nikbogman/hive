package hub

import (
	"context"
	"net"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/nikbogman/homelab/internal/routes"
)

// homelab-jobs pushes a pending Job for an x-jobs Stack: hub Wakes compute,
// for that Stack, and pushes the idle deadline out.
func TestJobsWatchWakesForPendingJobs(t *testing.T) {
	homelabJobs := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// The Worker's path (deployments/homelab-jobs/src/index.ts), kept from before the rename.
		if r.URL.Path != "/gateway" && r.URL.Path != "/pending" {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		if r.Header.Get("Authorization") != "Bearer gw" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		c, err := websocket.Accept(w, r, nil)
		if err != nil {
			return
		}
		defer c.CloseNow()
		c.Write(r.Context(), websocket.MessageText, []byte(`{"pending":{"unreel":1,"other":3}}`))
		c.Read(r.Context()) // hold until the client goes
	}))
	defer homelabJobs.Close()

	// compute: refuses until the magic packet "resumes" it.
	l, _ := net.Listen("tcp", "127.0.0.1:0")
	addr := l.Addr().String()
	l.Close()
	compute := &fakeCompute{start: func() {
		if l, err := net.Listen("tcp", addr); err == nil {
			go func() {
				for c, err := l.Accept(); err == nil; c, err = l.Accept() {
					c.Close()
				}
			}()
		}
	}}
	g := NewRouter("http://unused", "00:11:22:33:44:55", compute, noopLogger{})
	g.pollEvery = 10 * time.Millisecond
	before := g.idleAt.Load()

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go (&JobsWatch{
		URL: homelabJobs.URL, Token: "gw", Router: g, ProbeAddr: addr,
		Jobs: []routes.Job{{Stack: "unreel", IdleMinutes: 5}}, // "other" has no x-jobs here
	}).Run(ctx)

	for deadline := time.Now().Add(5 * time.Second); !g.autoWoken.Load(); time.Sleep(10 * time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatal("compute never woke")
		}
	}
	if n := compute.sends.Load(); n != 1 {
		t.Errorf("sent %d magic packets, want 1", n)
	}
	if g.idleAt.Load() < before+int64(4*time.Minute) {
		t.Error("a pending Job didn't push the idle deadline by the Stack's idle_minutes")
	}
	g.statusMu.Lock()
	by, pending := g.pending.by, g.jobsPending["unreel"]
	g.statusMu.Unlock()
	if by != "unreel" || pending != 1 {
		t.Errorf("woken by %q with %d pending, want unreel and 1", by, pending)
	}
}
