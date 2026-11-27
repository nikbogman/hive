package routes

import (
	"strings"
	"testing"
)

func TestRouteFromCompose(t *testing.T) {
	const svc = `"services":{"server":{"ports":[{"host_ip":"10.0.0.2","published":"2283"}]},"db":{}}`
	for in, want := range map[string]string{
		`{"name":"immich",` + svc + `,"x-route":{"service":"server","wake":true}}`:                                        "immich http://10.0.0.2:2283 wake",
		`{"name":"plain",` + svc + `}`:                                                                                    "not routed",
		`{"name":"x",` + svc + `,"x-route":{}}`:                                                                           "error: must name",
		`{"name":"x",` + svc + `,"x-route":{"service":"db"}}`:                                                             "error: LAN IP",
		`{"name":"x","services":{"a":{"ports":[{"host_ip":"0.0.0.0","published":"1"}]}},"x-route":{}}`:                    "error: LAN IP",
		`{"name":"one","services":{"a":{"ports":[{"host_ip":"10.0.0.2","published":"3000"}]}},"x-route":{"path":"/one"}}`: "one http://10.0.0.2:3000",
	} {
		r, ok, err := FromCompose([]byte(in))
		var got string
		switch {
		case err != nil:
			got = "error: " + err.Error()
		case !ok:
			got = "not routed"
		default:
			got = r.Name + " " + r.Upstream
			if r.Wake {
				got += " wake"
			}
		}
		if !strings.HasPrefix(want, "error: ") && got != want ||
			strings.HasPrefix(want, "error: ") && !strings.Contains(got, strings.TrimPrefix(want, "error: ")) {
			t.Errorf("%s: got %q, want %q", in, got, want)
		}
	}
}

func TestStackFromCompose(t *testing.T) {
	st, err := StackFromCompose([]byte(`{"name":"db","services":{"valkey":{"image":"valkey:9"},"postgres":{"image":"pgvector:pg17"}}}`))
	if err != nil {
		t.Fatal(err)
	}
	if st.Name != "db" || len(st.Services) != 2 || st.Services[0].Name != "postgres" || st.Services[1].Image != "valkey:9" {
		t.Errorf("got %+v", st)
	}
}

func TestJobFromCompose(t *testing.T) {
	j, ok, err := JobFromCompose([]byte(`{"name":"unreel","services":{"app":{}},"x-jobs":{"idle_minutes":5}}`))
	if err != nil || !ok || j.Stack != "unreel" || j.IdleMinutes != 5 {
		t.Errorf("got %+v %v %v", j, ok, err)
	}
	if _, ok, _ := JobFromCompose([]byte(`{"name":"plain","services":{}}`)); ok {
		t.Error("a stack without x-jobs runs no Jobs")
	}
	cfg, err := Parse([]byte(`{"idle_minutes":30,"routes":[],"jobs":[{"stack":"unreel"}]}`), "t")
	if err != nil || cfg.Jobs[0].IdleMinutes != 30 {
		t.Errorf("default idle_minutes: got %+v %v", cfg.Jobs, err)
	}
}
