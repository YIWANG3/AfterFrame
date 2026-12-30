"""The programs the sidecar starts, started without a window on Windows.

Windows gives a console program a console of its own when the process that
starts it has none, and shows that console in a terminal window. The
background jobs have none: the app starts them detached, so that they outlive
it. The ExifTool processes, RAW decoders and video tools a job started each
opened a terminal window on the user's screen; the resident sidecar's didn't,
since it has a console (a hidden one) for them to share.

On Windows a program also outlives the sidecar that started it, unless
end_with_this_process() ties it to the sidecar.

And the sidecar itself is started there with more than it was meant to have:
let_go_of_inherited_pipes().
"""

from __future__ import annotations

import subprocess
import sys
from typing import TypedDict

# subprocess.CREATE_NO_WINDOW, which only Python for Windows defines: the
# program gets a console that has no window.
CREATE_NO_WINDOW = 0x08000000


class NoWindow(TypedDict, total=False):
    creationflags: int


def no_window() -> NoWindow:
    """Keywords for subprocess.run() and Popen() that start a console program
    without a window on Windows; none elsewhere."""
    return {"creationflags": CREATE_NO_WINDOW} if sys.platform == "win32" else {}


def let_go_of_inherited_pipes() -> None:
    """Windows: close the pipes and sockets this process was given besides its
    own stdin, stdout and stderr. Once, as the process starts, before it opens
    or starts anything. Nothing elsewhere.

    Node starts a program there with every handle of the app that can be
    inherited, not only the three meant for it (until libuv 1.53; Electron 43
    has 1.52). One of those can be the pipe Chromium is just handing to its
    graphics process, as both start with the app. Chromium learns that this
    process has ended only from that pipe closing, which it doesn't while a
    sidecar holds the other end: a display driver that faulted then left the
    window frozen for good, waiting for a process that was gone.

    Which pipe is whose is not looked at: asking for a pipe's name waits while
    somebody reads from it. Consoles are left alone, since a program's
    connection to its own is an inheritable handle too."""
    if sys.platform != "win32":
        return
    import ctypes
    from ctypes import wintypes

    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.GetCurrentProcess.restype = wintypes.HANDLE
    kernel32.GetProcessHandleCount.argtypes = [wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD)]
    kernel32.GetStdHandle.argtypes = [wintypes.DWORD]
    kernel32.GetStdHandle.restype = wintypes.HANDLE
    kernel32.GetHandleInformation.argtypes = [wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD)]
    kernel32.GetFileType.argtypes = [wintypes.HANDLE]
    kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
    own = {kernel32.GetStdHandle(which & 0xFFFFFFFF) for which in (-10, -11, -12)}
    left = wintypes.DWORD()
    if not kernel32.GetProcessHandleCount(kernel32.GetCurrentProcess(), ctypes.byref(left)):
        return
    flags = wintypes.DWORD()
    # Handles are multiples of 4, and an inherited one has the number it had in the app.
    for handle in range(4, 1 << 18, 4):
        if not kernel32.GetHandleInformation(handle, ctypes.byref(flags)):
            continue
        # HANDLE_FLAG_INHERIT, FILE_TYPE_PIPE. Python's own are never inheritable.
        if flags.value & 1 and handle not in own and kernel32.GetFileType(handle) == 3:
            kernel32.CloseHandle(handle)
        left.value -= 1
        if not left.value:
            return


_job = None


def end_with_this_process(process: subprocess.Popen) -> None:
    """Windows: put `process` in a job that the system closes, killing what is
    in it, when this process ends, however it ends: a sidecar killed for a
    timeout doesn't leave its ExifTool polling or its FFmpeg encoding. Nothing
    elsewhere. Programs `process` starts are in the job too."""
    global _job
    if sys.platform != "win32":
        return
    import ctypes
    from ctypes import wintypes

    class _Basic(ctypes.Structure):
        _fields_ = [
            ("PerProcessUserTimeLimit", ctypes.c_int64),
            ("PerJobUserTimeLimit", ctypes.c_int64),
            ("LimitFlags", wintypes.DWORD),
            ("MinimumWorkingSetSize", ctypes.c_size_t),
            ("MaximumWorkingSetSize", ctypes.c_size_t),
            ("ActiveProcessLimit", wintypes.DWORD),
            ("Affinity", ctypes.c_size_t),
            ("PriorityClass", wintypes.DWORD),
            ("SchedulingClass", wintypes.DWORD),
        ]

    class _Extended(ctypes.Structure):
        _fields_ = [
            ("BasicLimitInformation", _Basic),
            ("IoInfo", ctypes.c_uint64 * 6),
            ("ProcessMemoryLimit", ctypes.c_size_t),
            ("JobMemoryLimit", ctypes.c_size_t),
            ("PeakProcessMemoryUsed", ctypes.c_size_t),
            ("PeakJobMemoryUsed", ctypes.c_size_t),
        ]

    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.CreateJobObjectW.restype = wintypes.HANDLE
    kernel32.SetInformationJobObject.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD]
    kernel32.AssignProcessToJobObject.argtypes = [wintypes.HANDLE, wintypes.HANDLE]
    if _job is None:
        job = kernel32.CreateJobObjectW(None, None)
        limits = _Extended()
        limits.BasicLimitInformation.LimitFlags = 0x2000  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        if not job or not kernel32.SetInformationJobObject(job, 9, ctypes.byref(limits), ctypes.sizeof(limits)):
            return  # JobObjectExtendedLimitInformation; without it, no watchdog
        _job = job
    kernel32.AssignProcessToJobObject(_job, int(process._handle))  # type: ignore[attr-defined,unused-ignore]
