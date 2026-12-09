package worker

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"
)

// The test binary doubles as the worker: with RUNNER_TEST_WORKER set it reads
// Jobs on stdin and answers per payload: "ok" → result, "err" → error,
// "crash" → exits, "garbage" → a non-JSON line.
func TestMain(m *testing.M) {
	if os.Getenv("RUNNER_TEST_WORKER") == "" {
		os.Exit(m.Run())
	}
	in := bufio.NewScanner(os.Stdin)
	for in.Scan() {
		var j Job
		json.Unmarshal(in.Bytes(), &j)
		var p string
		json.Unmarshal(j.Payload, &p)
		switch p {
		case "crash":
			os.Exit(1)
		case "garbage":
			fmt.Println("not json")
		case "err":
			fmt.Printf(`{"id":%q,"error":"boom"}`+"\n", j.ID)
		default:
			time.Sleep(30 * time.Millisecond) // long enough for a heartbeat
			fmt.Printf(`{"id":%q,"result":{"echo":%q}}`+"\n", j.ID, p)
		}
	}
}

func TestRun(t *testing.T) {
	var mu sync.Mutex
	queue := []string{"ok", "err", "crash", "garbage", "ok"}
	var got []string
	heartbeats := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		if r.Header.Get("Authorization") != "Bearer stk" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		body, _ := io.ReadAll(r.Body)
		switch {
		case r.URL.Path == "/claim":
			if len(queue) == 0 {
				w.WriteHeader(http.StatusNoContent)
				return
			}
			id := fmt.Sprintf("j%d", 5-len(queue))
			fmt.Fprintf(w, `{"id":%q,"type":"t","payload":%q,"lease_ms":60}`, id, queue[0])
			queue = queue[1:]
		case strings.HasSuffix(r.URL.Path, "/heartbeat"):
			heartbeats++
		default: // /jobs/<id>/done or /fail
			got = append(got, strings.TrimPrefix(r.URL.Path, "/jobs/")+" "+string(body))
		}
	}))
	defer srv.Close()

	exe, _ := os.Executable()
	t.Setenv("RUNNER_TEST_WORKER", "1")
	b := New(srv.URL, "stk", []string{exe})
	b.MinIdle, b.MaxIdle, b.Restart = 5*time.Millisecond, 10*time.Millisecond, time.Millisecond
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { b.Run(ctx); close(done) }()
	for deadline := time.Now().Add(10 * time.Second); time.Now().Before(deadline); time.Sleep(10 * time.Millisecond) {
		mu.Lock()
		n := len(got)
		mu.Unlock()
		if n == 5 {
			break
		}
	}
	cancel()
	<-done

	want := []string{
		`j0/done {"result":{"echo":"ok"}}`,
		`j1/fail {"error":"boom"}`,
		`j2/fail {"error":"worker exited"}`,
		`j3/fail {"error":"worker wrote a bad reply: not json"}`,
		`j4/done {"result":{"echo":"ok"}}`, // on a restarted worker
	}
	if strings.Join(got, "\n") != strings.Join(want, "\n") {
		t.Errorf("got\n%s\nwant\n%s", strings.Join(got, "\n"), strings.Join(want, "\n"))
	}
	if heartbeats == 0 {
		t.Error("no heartbeat during a Job longer than lease/3")
	}
}
