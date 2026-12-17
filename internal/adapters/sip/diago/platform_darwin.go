package diago

import (
	"os"
	"unsafe"

	"github.com/ebitengine/purego"
)

func init() {
	const procPIDTaskInfo = 4
	type taskInfo struct {
		virtualSize, residentSize uint64
		times                     [4]uint64
		counters                  [12]int32
	}
	var procPIDInfo func(int32, int32, uint64, *taskInfo, int32) int32
	addr, err := purego.Dlsym(purego.RTLD_DEFAULT, "proc_pidinfo")
	if err != nil {
		return
	}
	purego.RegisterFunc(&procPIDInfo, addr)
	residentMemory = func() int64 {
		var info taskInfo
		const size = int32(unsafe.Sizeof(info))
		if procPIDInfo(int32(os.Getpid()), procPIDTaskInfo, 0, &info, size) != size {
			return 0
		}
		return int64(info.residentSize)
	}
}
