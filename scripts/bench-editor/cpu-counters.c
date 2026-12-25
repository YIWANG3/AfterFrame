// What processes have executed so far, a line each: pid, CPU ms, instructions, cycles.
// lib.js (cpuCounters) builds and runs it: macOS keeps these counters for every process of
// the same user (proc_pid_rusage), and neither CDP nor Electron passes them on.
#include <libproc.h>
#include <mach/mach_time.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/resource.h>

int main(int argc, char **argv) {
  mach_timebase_info_data_t base;
  mach_timebase_info(&base);
  for (int i = 1; i < argc; i++) {
    struct rusage_info_v4 r;
    if (proc_pid_rusage(atoi(argv[i]), RUSAGE_INFO_V4, (rusage_info_t *)&r) != 0) {
      perror(argv[i]);
      return 1;
    }
    double ms = (double)(r.ri_user_time + r.ri_system_time) * base.numer / base.denom / 1e6;
    printf("%s %.3f %llu %llu\n", argv[i], ms, r.ri_instructions, r.ri_cycles);
  }
  return 0;
}
