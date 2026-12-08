"""Analyze one bench-contention run directory and print a Markdown summary
matching the tables in docs/review/2026-12-05-前后台资源争用梳理.md.

Usage:
  python3 scripts/bench-contention/analyze.py <out_dir>
"""
from __future__ import annotations

import csv
import json
import re
import sys
from collections import defaultdict
from pathlib import Path

TRACE_RE = re.compile(
    r"\[sidecar:resident\]\s+(\S+)\s+(\S+)\s+in\s+(\d+)ms\s+\((\w+),\s+ran\s+(\d+)ms,\s+queued:\s+(\d+)\)"
)


def pct(values: list[float], q: float) -> float | None:
    if not values:
        return None
    s = sorted(values)
    idx = min(len(s) - 1, max(0, int(len(s) * q)))
    return s[idx]


def fmt_ms(val: float | None) -> str:
    if val is None:
        return "—"
    if val >= 1000:
        return f"{val / 1000:.2f} s"
    return f"{val:.0f} ms"


def load_jsonl(path: Path) -> list[dict]:
    if not path.exists():
        return []
    rows = []
    for line in path.read_text(encoding="utf-8", errors="replace").splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            rows.append(json.loads(line))
        except json.JSONDecodeError:
            pass
    return rows


def main() -> int:
    if len(sys.argv) < 2:
        print("Usage: python3 analyze.py <run_dir>", file=sys.stderr)
        return 2
    run_dir = Path(sys.argv[1])

    events = load_jsonl(run_dir / "events.jsonl")
    probes = load_jsonl(run_dir / "probes.jsonl")

    # Phase order and wall durations from events.
    phase_order: list[str] = []
    phase_bounds: dict[str, list[int]] = {}
    true_idle_windows: dict[str, tuple[int, int]] = {}
    ti_starts: dict[str, int] = {}
    meta: dict = {}
    highlights: list[str] = []

    for ev in events:
        t = ev.get("type")
        if t == "meta":
            meta = ev
        elif t == "phase_start":
            name = ev["name"]
            if name not in phase_order:
                phase_order.append(name)
            phase_bounds.setdefault(name, [ev["ts_ms"], ev["ts_ms"]])[0] = ev["ts_ms"]
        elif t == "phase_end":
            name = ev["name"]
            phase_bounds.setdefault(name, [ev["ts_ms"], ev["ts_ms"]])[1] = ev["ts_ms"]
        elif t in ("true_idle_gallery_start", "true_idle_people_start"):
            ti_starts[t.replace("_start", "")] = ev["ts_ms"]
        elif t in ("true_idle_gallery_end", "true_idle_people_end"):
            key = t.replace("_end", "")
            if key in ti_starts:
                true_idle_windows[key] = (ti_starts[key], ev["ts_ms"])
        elif t in ("first_card", "watched_scan_done", "verify_done", "visual_done", "people_done", "people_end_status"):
            highlights.append(f"- `{t}`: `{json.dumps({k: v for k, v in ev.items() if k not in ('ts_ms', 'phase', 'type')}, ensure_ascii=False)}`")

    # Parse app.log sidecar traces, timeouts, restarts, and fallbacks.
    traces_by_phase: dict[str, dict[str, list[tuple[int, int, int, str]]]] = defaultdict(lambda: defaultdict(list))
    true_idle_calls: dict[str, dict[str, int]] = {k: defaultdict(int) for k in true_idle_windows}
    timeouts = 0
    restarts = 0
    fallbacks = 0
    app_log = run_dir / "app.log"
    if app_log.exists():
        for line in app_log.read_text(encoding="utf-8", errors="replace").splitlines():
            parts = line.split("\t", 3)
            if len(parts) < 4:
                continue
            try:
                ts_ms = int(parts[0])
            except ValueError:
                continue
            phase, _src, body = parts[1], parts[2], parts[3]
            if "restarting its process" in body:
                restarts += 1
            if "falling back to one-shot" in body:
                fallbacks += 1
            m = TRACE_RE.search(body)
            if m:
                outcome, cmd, total_ms, lane, ran_ms = m.group(1), m.group(2), int(m.group(3)), m.group(4), int(m.group(5))
                if outcome == "TIMEOUT":
                    timeouts += 1
                queued_at = ts_ms - total_ms
                traces_by_phase[phase][lane].append((ts_ms, queued_at, ran_ms, cmd))
                for key, (lo, hi) in true_idle_windows.items():
                    if lo <= ts_ms <= hi:
                        true_idle_calls[key][f"{cmd} ({lane})"] += 1

    # Group probes.
    by_phase_kind: dict[tuple[str, str], list[dict]] = defaultdict(list)
    for pr in probes:
        by_phase_kind[(pr["phase"], pr["kind"])].append(pr)

    # Load procs.csv & system.csv.
    procs_by_phase_role: dict[tuple[str, str], list[dict]] = defaultdict(list)
    all_by_role: dict[str, list[dict]] = defaultdict(list)
    if (run_dir / "procs.csv").exists():
        with (run_dir / "procs.csv").open(encoding="utf-8") as fp:
            for row in csv.DictReader(fp):
                procs_by_phase_role[(row["phase"], row["role"])].append(row)
                all_by_role[row["role"]].append(row)

    sys_by_phase: dict[str, list[dict]] = defaultdict(list)
    max_wal_kb = 0.0
    if (run_dir / "system.csv").exists():
        with (run_dir / "system.csv").open(encoding="utf-8") as fp:
            for row in csv.DictReader(fp):
                sys_by_phase[row["phase"]].append(row)
                max_wal_kb = max(max_wal_kb, float(row["wal_kb"] or 0))

    print(f"# Contention Benchmark Summary — {run_dir.name}\n")
    if meta:
        print(f"- Executable: `{meta.get('executable')}`")
        print(f"- Source catalog (cloned): `{meta.get('catalog')}`")
        print(f"- Dropped people rows in clone: `{meta.get('droppedPeople')}`")
    print(f"- Sidecar health: timeouts={timeouts}, restarts={restarts}, one-shot fallbacks={fallbacks}, max WAL={max_wal_kb:.1f} KB")
    for h in highlights:
        print(h)

    print("\n## Click to Inspector & Video Hover (p50 / p90 / max)")
    print("| Phase | Clicks (ok/fail) | p50 | p90 | max | Video hover+click (n / max) | Net RX avg |")
    print("|---|---:|---:|---:|---:|---:|---:|")
    for ph in phase_order:
        clicks = by_phase_kind[(ph, "click")]
        ok_ms = [c["ms"] for c in clicks if c.get("ok")]
        fail_n = sum(1 for c in clicks if not c.get("ok"))
        vh = [c["ms"] for c in by_phase_kind[(ph, "video_hover_click")] if c.get("ok")]
        rx = [float(r["rx_mbps"]) for r in sys_by_phase[ph]]
        rx_s = f"{sum(rx) / len(rx):.1f} MB/s" if rx else "—"
        vh_s = f"{len(vh)} / {fmt_ms(max(vh))}" if vh else "—"
        print(f"| {ph} | {len(ok_ms)}/{fail_n} | {fmt_ms(pct(ok_ms, 0.5))} | {fmt_ms(pct(ok_ms, 0.9))} | {fmt_ms(max(ok_ms) if ok_ms else None)} | {vh_s} | {rx_s} |")

    print("\n## Grid Page, Scroll Thumbnails & Folder List (p50 / max)")
    print("| Phase | Grid page (p50 / p90 / max) | Scroll thumbs (p50 / max) | Folder list (n / p50 / max / fail) |")
    print("|---|---|---|---|")
    for ph in phase_order:
        gp = [r["ms"] for r in by_phase_kind[(ph, "grid_page")] if r.get("ok")]
        sc = [r["ms"] for r in by_phase_kind[(ph, "scroll_thumbs")] if r.get("ok")]
        fl_all = by_phase_kind[(ph, "list_folders")]
        fl = [r["ms"] for r in fl_all if r.get("ok")]
        fl_fail = sum(1 for r in fl_all if not r.get("ok"))
        gp_s = f"{fmt_ms(pct(gp, 0.5))} / {fmt_ms(pct(gp, 0.9))} / {fmt_ms(max(gp) if gp else None)}"
        sc_s = f"{fmt_ms(pct(sc, 0.5))} / {fmt_ms(max(sc) if sc else None)}"
        fl_s = f"{len(fl)} / {fmt_ms(pct(fl, 0.5))} / {fmt_ms(max(fl) if fl else None)} / {fl_fail}"
        print(f"| {ph} | {gp_s} | {sc_s} | {fl_s} |")

    print("\n## Sidecar Lane Busy % (service time / phase duration)")
    print("| Phase | Duration | interactive | sources | background | Top commands |")
    print("|---|---:|---:|---:|---:|---|")
    for idx, ph in enumerate(phase_order):
        bounds = phase_bounds.get(ph)
        start_ms = bounds[0] if bounds else 0
        end_ms_bound = bounds[1] if bounds and bounds[1] > start_ms else (
            phase_bounds[phase_order[idx + 1]][0] if idx + 1 < len(phase_order) else start_ms
        )
        dur_ms = max(1, end_ms_bound - start_ms)
        busy: dict[str, float] = {}
        cmd_ms: dict[str, int] = defaultdict(int)
        for lane in ("interactive", "sources", "background"):
            entries = sorted(traces_by_phase[ph].get(lane, []), key=lambda x: x[0])
            prev_end = 0
            service = 0
            for end_ms, queued_ms, ran_ms, cmd in entries:
                svc = max(0, end_ms - max(prev_end, queued_ms))
                service += min(svc, ran_ms + 50) if prev_end == 0 else svc
                prev_end = max(prev_end, end_ms)
                cmd_ms[f"{cmd}({lane[0]})"] += ran_ms
            busy[lane] = service / dur_ms * 100.0
        top = ", ".join(f"{k}:{v/1000:.1f}s" for k, v in sorted(cmd_ms.items(), key=lambda kv: -kv[1])[:3]) or "—"
        print(f"| {ph} | {dur_ms/1000:.0f}s | {busy['interactive']:.1f}% | {busy['sources']:.1f}% | {busy['background']:.1f}% | {top} |")

    if true_idle_windows:
        print("\n## True Idle Check (C3)")
        for key, (lo, hi) in true_idle_windows.items():
            calls = dict(true_idle_calls.get(key, {}))
            print(f"- `{key}` ({(hi - lo) / 1000:.1f}s): sidecar calls = `{calls}`")

    print("\n## Memory & CPU by Role (entire run)")
    print("| Role | Samples | CPU avg | Footprint p50 | Footprint max | Lifetime max | Disk write avg |")
    print("|---|---:|---:|---:|---:|---:|---:|")
    for role in sorted(all_by_role):
        rows = all_by_role[role]
        cpus = [float(r["cpu_pct"]) for r in rows]
        mems = [float(r["footprint_mb"]) for r in rows]
        peaks = [float(r["peak_mb"]) for r in rows]
        wrs = [float(r["write_kbps"]) for r in rows]
        print(
            f"| {role} | {len(rows)} | {sum(cpus)/len(cpus):.2f}% | "
            f"{pct(mems, 0.5):.1f} MB | {max(mems):.1f} MB | {max(peaks):.1f} MB | {sum(wrs)/len(wrs):.1f} KB/s |"
        )

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
