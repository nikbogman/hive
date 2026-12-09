//go:build !linux

package sysinfo

func diskUsage(string) (used, total uint64, ok bool) { return 0, 0, false }
