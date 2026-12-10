package hub

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"time"

	"github.com/coder/websocket"
	"github.com/nikbogman/homelab/internal/routes"
)

// JobsWatch Wakes compute while a Stack with an x-jobs block has Jobs pending in
// homelab-jobs, and keeps it up for that Stack's idle_minutes after the last
// one. homelab-jobs pushes the counts over a WebSocket that hub dials out
// to, so nothing on hub is reachable from Cloudflare.
type JobsWatch struct {
	URL, Token string // homelab-jobs and hub's token for it
	Jobs       []routes.Job
	Router     *Router
	// ProbeAddr is a Stack's upstream on compute, which the Wake polls until it
	// answers: the same one RunProbe dials.
	ProbeAddr string
	Client    *http.Client

	// Every re-applies the last counts: keeps compute's idle deadline moving
	// while Jobs are pending, and retries a Wake that timed out.
	Every time.Duration
}

// Run keeps the WebSocket up until ctx ends. While it's down it polls
// GET /pending before every reconnect, at most a minute apart.
func (j *JobsWatch) Run(ctx context.Context) {
	if j.Client == nil {
		j.Client = &http.Client{Timeout: 10 * time.Second}
	}
	if j.Every == 0 {
		j.Every = 30 * time.Second
	}
	counts := make(chan map[string]int, 1)
	go j.apply(ctx, counts)

	backoff := time.Second
	for ctx.Err() == nil {
		connected := time.Now()
		err := j.stream(ctx, counts)
		if ctx.Err() != nil {
			return
		}
		if time.Since(connected) > time.Minute {
			backoff = time.Second
		}
		log.Printf("hub: homelab-jobs socket: %v; reconnecting in %s", err, backoff)
		if p, err := j.poll(ctx); err == nil {
			send(counts, p)
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(backoff):
		}
		backoff = min(backoff*2, time.Minute)
	}
}

func (j *JobsWatch) stream(ctx context.Context, counts chan map[string]int) error {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	// The Worker keeps its old path name (like its GATEWAY_TOKEN secret).
	c, _, err := websocket.Dial(ctx, j.URL+"/gateway", &websocket.DialOptions{
		HTTPClient: j.Client,
		HTTPHeader: http.Header{"Authorization": {"Bearer " + j.Token}},
	})
	if err != nil {
		return err
	}
	defer c.CloseNow()
	// homelab-jobs answers "ping" with "pong" without waking its DO; a socket
	// that stays silent for three pings is dead, Wi-Fi drop or not.
	go func() {
		t := time.NewTicker(30 * time.Second)
		defer t.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-t.C:
				c.Write(ctx, websocket.MessageText, []byte("ping"))
			}
		}
	}()
	for {
		rctx, rcancel := context.WithTimeout(ctx, 100*time.Second)
		_, data, err := c.Read(rctx)
		rcancel()
		if err != nil {
			return err
		}
		if string(data) == "pong" {
			continue
		}
		var msg struct {
			Pending map[string]int `json:"pending"`
		}
		if err := json.Unmarshal(data, &msg); err == nil && msg.Pending != nil {
			send(counts, msg.Pending)
		}
	}
}

func (j *JobsWatch) poll(ctx context.Context) (map[string]int, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, j.URL+"/pending", nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+j.Token)
	resp, err := j.Client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("homelab-jobs /pending: %s", resp.Status)
	}
	var msg struct {
		Pending map[string]int `json:"pending"`
	}
	err = json.NewDecoder(resp.Body).Decode(&msg)
	return msg.Pending, err
}

// send keeps only the latest counts: an old snapshot is never worth acting on.
func send(ch chan map[string]int, p map[string]int) {
	select {
	case <-ch:
	default:
	}
	ch <- p
}

func (j *JobsWatch) apply(ctx context.Context, counts chan map[string]int) {
	t := time.NewTicker(j.Every)
	defer t.Stop()
	last := map[string]int{}
	for {
		select {
		case <-ctx.Done():
			return
		case p := <-counts:
			last = p
		case <-t.C:
		}
		j.Router.SetJobsPending(last)
		for _, job := range j.Jobs {
			if last[job.Stack] > 0 {
				j.Router.JobPending(job.Stack, time.Duration(job.IdleMinutes)*time.Minute, j.ProbeAddr)
			}
		}
	}
}

// JobPending counts as use of compute on stack's behalf, like a request to a
// Wake route: it pushes the idle deadline and, with auto-wake on, Wakes compute.
func (g *Router) JobPending(stack string, idle time.Duration, probeAddr string) {
	g.touch(idle)
	if g.autoWake.Load() && probeAddr != "" {
		go func() {
			ctx, cancel := context.WithTimeout(context.Background(), g.wakeTimeout)
			defer cancel()
			g.awake(ctx, probeAddr, stack)
		}()
	}
}

// SetJobsPending records homelab-jobs' latest counts, for GET /status. A
// Stack's count going down is Jobs finishing (done or dead), logged as a
// "jobs" event.
func (g *Router) SetJobsPending(p map[string]int) {
	now := time.Now()
	g.statusMu.Lock()
	changed := false
	for stack, before := range g.jobsPending {
		if done := before - p[stack]; done > 0 {
			g.jobsDone(stack, done, now)
			changed = true
		}
	}
	g.jobsPending = p
	g.trimEvents(now)
	g.statusMu.Unlock()
	if changed {
		g.save()
	}
}

// jobsDone adds n to stack's latest "jobs" event if it's recent, else starts
// one. Caller holds statusMu.
func (g *Router) jobsDone(stack string, n int, now time.Time) {
	evs := g.host.Events
	for i := len(evs) - 1; i >= 0 && now.Sub(evs[i].At) < jobsCoalesce; i-- {
		if evs[i].Type == "jobs" && evs[i].Stack == stack {
			// Moved to the end, at now, so events stay in time order.
			n += evs[i].Count
			evs = append(evs[:i], evs[i+1:]...)
			break
		}
	}
	g.host.Events = append(evs, Event{At: now, Type: "jobs", Stack: stack, Count: n})
}
