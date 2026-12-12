"""1 Hz resource sampler for the contention benchmark (macOS).

Samples every process in the launched Electron app's process tree via
proc_pid_rusage(RUSAGE_INFO_V4), network interface throughput via netstat,
and the clone catalog's SQLite WAL size. Reads the current phase tag from
<out_dir>/phase.txt written by measure.js.

Usage:
  python3 sampler.py --root-pid <pid> --catalog <clone.afcatalog> --out <dir> [--net-if en1] [--interval 1.0]
"""
from __future__ import annotations

import argparse
import csv
import ctypes
import ctypes.util
import signal
import subprocess
import time
from pathlib import Path

_RUSAGE_FIELDS = (
    "user_time system_time pkg_idle_wkups interrupt_wkups pageins wired_size resident_size "
    "phys_footprint proc_start_abstime proc_exit_abstime child_user_time child_system_time "
    "child_pkg_idle_wkups child_interrupt_wkups child_pageins child_elapsed_abstime "
    "diskio_bytesread diskio_byteswritten cpu_time_qos_default cpu_time_qos_maintenance "
    "cpu_time_qos_background cpu_time_qos_utility cpu_time_qos_legacy cpu_time_qos_user_initiated "
    "cpu_time_qos_user_interactive billed_system_time serviced_system_time logical_writes "
    "lifetime_max_phys_footprint instructions cycles billed_energy serviced_energy "
    "interval_max_phys_footprint runnable_time"
).split()


class RusageInfoV4(ctypes.Structure):
    _fields_ = [("uuid", ctypes.c_uint8 * 16)] + [(name, ctypes.c_uint64) for name in _RUSAGE_FIELDS]


_libproc = ctypes.CDLL(ctypes.util.find_library("proc"))


def proc_rusage(pid: int) -> RusageInfoV4 | None:
    info = RusageInfoV4()
    if _libproc.proc_pid_rusage(pid, 4, ctypes.byref(info)) != 0:
        return None
    return info


def walk_process_tree(root_pid: int) -> list[tuple[int, int, str]]:
    """Return [(pid, nice, args), ...] for root_pid and all its descendants."""
    try:
        out = subprocess.check_output(["ps", "-eo", "pid=,ppid=,nice=,args="], text=True, stderr=subprocess.DEVNULL)
    except (OSError, subprocess.SubprocessError):
        return []
    children: dict[int, list[int]] = {}
    meta: dict[int, tuple[int, str]] = {}
    for line in out.splitlines():
        parts = line.strip().split(None, 3)
        if len(parts) < 4:
            continue
        try:
            pid = int(parts[0])
            ppid = int(parts[1])
            nice = int(parts[2])
        except ValueError:
            continue
        children.setdefault(ppid, []).append(pid)
        meta[pid] = (nice, parts[3])
    result: list[tuple[int, int, str]] = []
    seen: set[int] = set()
    stack = [root_pid]
    while stack:
        pid = stack.pop()
        if pid in seen or pid not in meta:
            continue
        seen.add(pid)
        nice, args = meta[pid]
        result.append((pid, nice, args))
        stack.extend(children.get(pid, []))
    return result


def classify_process(pid: int, root_pid: int, nice: int, args: str, serve_order: dict[int, str]) -> str:
    if pid == root_pid:
        return "electron-main"
    if "people-worker" in args:
        return "people-worker"
    if "image-features" in args:
        return "image-features"
    if "video-tool" in args:
        return "video-tool"
    if "exiftool" in args:
        return "exiftool"
    if "media_workspace" in args or "media-workspace" in args or "afterframe-sidecar" in args:
        if " run-import-job" in args:
            return "job-import"
        if " run-visual-job" in args:
            return "job-visual"
        if " run-people-index-job" in args:
            return "job-people"
        if " run-verify-job" in args:
            return "job-verify"
        if " run-watched-scan-job" in args:
            return "job-watched-scan"
        if " serve" in args:
            if pid not in serve_order:
                if nice > 0:
                    serve_order[pid] = "sidecar-background"
                elif "sidecar-interactive" not in serve_order.values():
                    serve_order[pid] = "sidecar-interactive"
                else:
                    serve_order[pid] = "sidecar-sources"
            return serve_order[pid]
        return "sidecar-oneshot"
    if "--type=renderer" in args:
        return "electron-renderer"
    if "--type=gpu-process" in args:
        return "electron-gpu"
    if "--type=utility" in args:
        return "electron-utility"
    return "other"


def detect_net_interface(preferred: str | None) -> str:
    if preferred:
        return preferred
    try:
        route = subprocess.check_output(["route", "-n", "get", "default"], text=True, stderr=subprocess.DEVNULL)
        for line in route.splitlines():
            if "interface:" in line:
                return line.split(":", 1)[1].strip()
    except (OSError, subprocess.SubprocessError):
        pass
    return "en1"


def net_bytes(iface: str) -> tuple[int, int]:
    """Return (rx_bytes, tx_bytes) for macOS interface `iface` via netstat -ibn."""
    try:
        out = subprocess.check_output(["netstat", "-ibn", "-I", iface], text=True, stderr=subprocess.DEVNULL)
    except (OSError, subprocess.SubprocessError):
        return (0, 0)
    for line in out.splitlines()[1:]:
        parts = line.split()
        # Look for the <Link#N> row, which holds interface-wide byte counters.
        if len(parts) >= 10 and parts[0] == iface and "<Link#" in parts[2]:
            try:
                return (int(parts[6]), int(parts[9]))
            except ValueError:
                pass
    return (0, 0)


def read_phase(phase_file: Path) -> str:
    try:
        return phase_file.read_text(encoding="utf-8").strip() or "unknown"
    except OSError:
        return "unknown"


def wal_bytes(catalog_dir: Path) -> int:
    try:
        return (catalog_dir / "catalog.sqlite3-wal").stat().st_size
    except OSError:
        return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="1 Hz process, network and WAL sampler for bench-contention")
    parser.add_argument("--root-pid", type=int, required=True)
    parser.add_argument("--catalog", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--net-if", default=None)
    parser.add_argument("--interval", type=float, default=1.0)
    args = parser.parse_args()

    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    catalog_dir = Path(args.catalog)
    phase_file = out_dir / "phase.txt"
    iface = detect_net_interface(args.net_if)

    stop = False

    def handle_stop(_signum, _frame):
        nonlocal stop
        stop = True

    signal.signal(signal.SIGTERM, handle_stop)
    signal.signal(signal.SIGINT, handle_stop)

    prev_proc: dict[int, tuple[float, int, int, int, int, int]] = {}
    serve_order: dict[int, str] = {}
    prev_net_t = time.monotonic()
    prev_rx, prev_tx = net_bytes(iface)

    procs_fp = (out_dir / "procs.csv").open("w", newline="", encoding="utf-8")
    sys_fp = (out_dir / "system.csv").open("w", newline="", encoding="utf-8")
    procs_w = csv.writer(procs_fp)
    sys_w = csv.writer(sys_fp)
    procs_w.writerow([
        "ts_ms", "phase", "pid", "role", "nice", "cpu_pct",
        "footprint_mb", "peak_mb", "resident_mb",
        "read_kbps", "write_kbps", "logical_write_kbps", "wkups_s",
    ])
    sys_w.writerow(["ts_ms", "phase", "iface", "rx_mbps", "tx_mbps", "wal_kb", "tree_cpu_pct", "tree_footprint_mb"])

    try:
        while not stop:
            loop_start = time.monotonic()
            now_ms = int(time.time() * 1000)
            phase = read_phase(phase_file)

            tree = walk_process_tree(args.root_pid)
            if not tree:
                break

            # Drop dead serve PIDs so restarts classify cleanly.
            live_pids = {pid for pid, _, _ in tree}
            for dead in [p for p in serve_order if p not in live_pids]:
                del serve_order[dead]

            total_cpu = 0.0
            total_mem = 0.0
            for pid, nice, cmd in tree:
                info = proc_rusage(pid)
                if info is None:
                    continue
                role = classify_process(pid, args.root_pid, nice, cmd, serve_order)
                cpu_ns = info.user_time + info.system_time
                wkups = info.pkg_idle_wkups + info.interrupt_wkups
                footprint_mb = info.phys_footprint / 1048576.0
                peak_mb = info.lifetime_max_phys_footprint / 1048576.0
                resident_mb = info.resident_size / 1048576.0

                cpu_pct = 0.0
                read_kbps = 0.0
                write_kbps = 0.0
                lwrite_kbps = 0.0
                wkups_s = 0.0
                prev = prev_proc.get(pid)
                if prev is not None:
                    dt = max(1e-3, loop_start - prev[0])
                    cpu_pct = max(0.0, (cpu_ns - prev[1]) / (dt * 1e9) * 100.0)
                    read_kbps = max(0.0, (info.diskio_bytesread - prev[2]) / 1024.0 / dt)
                    write_kbps = max(0.0, (info.diskio_byteswritten - prev[3]) / 1024.0 / dt)
                    lwrite_kbps = max(0.0, (info.logical_writes - prev[4]) / 1024.0 / dt)
                    wkups_s = max(0.0, (wkups - prev[5]) / dt)
                prev_proc[pid] = (loop_start, cpu_ns, info.diskio_bytesread, info.diskio_byteswritten, info.logical_writes, wkups)

                total_cpu += cpu_pct
                total_mem += footprint_mb
                procs_w.writerow([
                    now_ms, phase, pid, role, nice, f"{cpu_pct:.2f}",
                    f"{footprint_mb:.1f}", f"{peak_mb:.1f}", f"{resident_mb:.1f}",
                    f"{read_kbps:.1f}", f"{write_kbps:.1f}", f"{lwrite_kbps:.1f}", f"{wkups_s:.1f}",
                ])

            for dead in [p for p in prev_proc if p not in live_pids]:
                del prev_proc[dead]

            rx, tx = net_bytes(iface)
            dt_net = max(1e-3, loop_start - prev_net_t)
            rx_mbps = max(0.0, (rx - prev_rx) / 1048576.0 / dt_net)
            tx_mbps = max(0.0, (tx - prev_tx) / 1048576.0 / dt_net)
            prev_net_t, prev_rx, prev_tx = loop_start, rx, tx

            sys_w.writerow([
                now_ms, phase, iface, f"{rx_mbps:.2f}", f"{tx_mbps:.2f}",
                f"{wal_bytes(catalog_dir) / 1024.0:.1f}", f"{total_cpu:.2f}", f"{total_mem:.1f}",
            ])
            procs_fp.flush()
            sys_fp.flush()

            sleep_for = args.interval - (time.monotonic() - loop_start)
            if sleep_for > 0:
                time.sleep(sleep_for)
    finally:
        procs_fp.close()
        sys_fp.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
