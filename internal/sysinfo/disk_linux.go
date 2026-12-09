package sysinfo

import "syscall"

func diskUsage(path string) (used, total uint64, ok bool) {
	var st syscall.Statfs_t
	if syscall.Statfs(path, &st) != nil {
		return 0, 0, false
	}
	bs := uint64(st.Bsize)
	total = st.Blocks * bs
	return total - st.Bfree*bs, total, true
}
