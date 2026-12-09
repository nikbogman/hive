// Package worker runs a runner's Jobs: it claims them from homelab-jobs and
// hands each to a long-running worker process as one JSON line on its stdin,
// then reads one JSON line back from its stdout. The worker process can be in
// any language and needs no SDK or server.
package worker

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"os/exec"
	"strings"
	"time"
)

// Job is what the worker reads: one line per Job.
type Job struct {
	ID      string          `json:"id"`
	Type    string          `json:"type"`
	Payload json.RawMessage `json:"payload"`
}

// reply is what the worker writes back: id plus result, or id plus error.
type reply struct {
	ID     string          `json:"id"`
	Result json.RawMessage `json:"result"`
	Error  *string         `json:"error"`
}

type Runner struct {
	URL    string // homelab-jobs, e.g. https://homelab-jobs.<account>.workers.dev
	Token  string // the Stack's token: it says which Stack this is
	Cmd    []string
	Client *http.Client

	MinIdle, MaxIdle time.Duration // backoff between empty claims
	Restart          time.Duration // pause before restarting a dead worker
}

func New(url, token string, cmd []string) *Runner {
	return &Runner{
		URL: strings.TrimRight(url, "/"), Token: token, Cmd: cmd,
		Client:  &http.Client{Timeout: 30 * time.Second},
		MinIdle: 5 * time.Second, MaxIdle: 60 * time.Second, Restart: time.Second,
	}
}

type worker struct {
	cmd   *exec.Cmd
	stdin io.WriteCloser
	lines chan []byte // closed when stdout ends: the worker is gone
}

func (b *Runner) start() (*worker, error) {
	cmd := exec.Command(b.Cmd[0], b.Cmd[1:]...)
	cmd.Stderr = os.Stderr // the worker's logs; stdout carries replies
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return nil, err
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	w := &worker{cmd: cmd, stdin: stdin, lines: make(chan []byte)}
	go func() {
		defer close(w.lines)
		r := bufio.NewReaderSize(stdout, 1<<20)
		for {
			line, err := r.ReadBytes('\n')
			if len(bytes.TrimSpace(line)) > 0 {
				w.lines <- line
			}
			if err != nil {
				return
			}
		}
	}()
	return w, nil
}

func (w *worker) stop() {
	w.stdin.Close()
	w.cmd.Process.Kill()
	for range w.lines { // drain, so the reader goroutine ends
	}
	w.cmd.Wait()
}

// Run claims and runs Jobs, one at a time, until ctx ends. A Job that's
// mid-run when ctx ends is left to its lease, which hands it out again.
func (b *Runner) Run(ctx context.Context) error {
	var w *worker
	defer func() {
		if w != nil {
			w.stop()
		}
	}()
	idle := b.MinIdle
	for ctx.Err() == nil {
		if w == nil {
			var err error
			if w, err = b.start(); err != nil {
				return fmt.Errorf("start worker: %w", err)
			}
		}
		job, lease, err := b.claim(ctx)
		if err != nil || job == nil {
			if err != nil && ctx.Err() == nil {
				log.Printf("runner: claim: %v", err)
			}
			sleep(ctx, idle)
			idle = min(idle*2, b.MaxIdle)
			continue
		}
		idle = b.MinIdle
		if !b.run(ctx, w, job, lease) {
			w.stop()
			w = nil
			sleep(ctx, b.Restart)
		}
	}
	return nil
}

// run hands one Job to the worker and reports how it went. false: the
// worker is gone or confused, so start a fresh one.
func (b *Runner) run(ctx context.Context, w *worker, job *Job, lease time.Duration) bool {
	line, _ := json.Marshal(job)
	if _, err := w.stdin.Write(append(line, '\n')); err != nil {
		b.finish(ctx, job.ID, "fail", map[string]string{"error": "worker exited"})
		return false
	}
	beat := time.NewTicker(lease / 3)
	defer beat.Stop()
	for {
		select {
		case <-ctx.Done():
			return true
		case <-beat.C:
			b.post(ctx, "/jobs/"+job.ID+"/heartbeat", struct{}{})
		case out, ok := <-w.lines:
			if !ok {
				b.finish(ctx, job.ID, "fail", map[string]string{"error": "worker exited"})
				return false
			}
			var r reply
			if err := json.Unmarshal(out, &r); err != nil || r.ID != job.ID {
				b.finish(ctx, job.ID, "fail", map[string]string{"error": "worker wrote a bad reply: " + truncate(out)})
				return false
			}
			if r.Error != nil {
				b.finish(ctx, job.ID, "fail", map[string]string{"error": *r.Error})
			} else {
				b.finish(ctx, job.ID, "done", map[string]json.RawMessage{"result": orNull(r.Result)})
			}
			return true
		}
	}
}

// claim returns the next Job, or nil when there's none.
func (b *Runner) claim(ctx context.Context) (*Job, time.Duration, error) {
	resp, err := b.post(ctx, "/claim", struct{}{})
	if err != nil {
		return nil, 0, err
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusNoContent {
		return nil, 0, nil
	}
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		return nil, 0, fmt.Errorf("%s: %s", resp.Status, bytes.TrimSpace(body))
	}
	var j struct {
		Job
		LeaseMS int64 `json:"lease_ms"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&j); err != nil {
		return nil, 0, err
	}
	return &j.Job, time.Duration(j.LeaseMS) * time.Millisecond, nil
}

// finish reports a Job's outcome, retrying a few times: if it never gets
// through, the lease runs out and the Job runs again.
func (b *Runner) finish(ctx context.Context, id, how string, body any) {
	for i := 0; i < 5 && ctx.Err() == nil; i++ {
		resp, err := b.post(ctx, "/jobs/"+id+"/"+how, body)
		if err == nil {
			resp.Body.Close()
			if resp.StatusCode < 500 { // 409: the lease is gone, nothing to retry
				return
			}
		}
		sleep(ctx, time.Duration(i+1)*time.Second)
	}
	log.Printf("runner: couldn't report %s for Job %s; its lease will hand it out again", how, id)
}

func (b *Runner) post(ctx context.Context, path string, body any) (*http.Response, error) {
	data, _ := json.Marshal(body)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, b.URL+path, bytes.NewReader(data))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+b.Token)
	req.Header.Set("Content-Type", "application/json")
	resp, err := b.Client.Do(req)
	if err == nil && path != "/claim" { // only claim's body is read
		io.Copy(io.Discard, resp.Body)
		resp.Body.Close()
	}
	return resp, err
}

func sleep(ctx context.Context, d time.Duration) {
	select {
	case <-ctx.Done():
	case <-time.After(d):
	}
}

func orNull(r json.RawMessage) json.RawMessage {
	if len(r) == 0 {
		return json.RawMessage("null")
	}
	return r
}

func truncate(b []byte) string {
	s := strings.TrimSpace(string(b))
	if len(s) > 200 {
		s = s[:200] + "…"
	}
	return s
}

var ErrUsage = errors.New("usage: runner [--] <worker command> [args...]")
