package sysinfo

import "testing"

func TestParse(t *testing.T) {
	total, avail := parseMeminfo("MemTotal:        1883136 kB\nMemFree:          100000 kB\nMemAvailable:     524288 kB\n")
	if total != 1883136*1024 || avail != 524288*1024 {
		t.Fatalf("meminfo: %d %d", total, avail)
	}
	if up := parseUptime("3562512.33 7000000.00\n"); up != 3562512.33 {
		t.Fatalf("uptime: %v", up)
	}
	if os := field("NAME=\"Ubuntu\"\nPRETTY_NAME=\"Ubuntu 26.04 LTS\"\n", "PRETTY_NAME", '='); os != `"Ubuntu 26.04 LTS"` {
		t.Fatalf("os-release: %q", os)
	}
	if cpu := field("processor\t: 0\nmodel name\t: AMD Ryzen 3 3250U with Radeon Graphics\n", "model name", ':'); cpu != "AMD Ryzen 3 3250U with Radeon Graphics" {
		t.Fatalf("cpuinfo: %q", cpu)
	}
}
