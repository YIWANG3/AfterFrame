"""Every program the sidecar starts is started without a window on Windows:
there a background job's ExifTool, RAW decoder or video tool otherwise opens
a terminal window on the user's screen (media_workspace.processes). Nothing
shows it on macOS, so the sources are checked.

And the sidecar keeps no pipe of the app's that it was started with there."""
from __future__ import annotations

import ast
import json
import os
import subprocess
import sys
import tempfile
import threading
import unittest
from collections.abc import Iterator
from pathlib import Path
from unittest import mock

import media_workspace
from media_workspace import processes

PACKAGE = Path(media_workspace.__file__).parent
STARTERS = {"Popen", "run", "call", "check_call", "check_output"}


def _starts(tree: ast.AST) -> Iterator[ast.Call]:
    """The subprocess calls in `tree` that start a program."""
    for node in ast.walk(tree):
        if (
            isinstance(node, ast.Call)
            and isinstance(node.func, ast.Attribute)
            and isinstance(node.func.value, ast.Name)
            and node.func.value.id == "subprocess"
            and node.func.attr in STARTERS
        ):
            yield node


def _without_window(call: ast.Call) -> bool:
    return any(
        keyword.arg is None
        and isinstance(keyword.value, ast.Call)
        and isinstance(keyword.value.func, ast.Name)
        and keyword.value.func.id == "no_window"
        for keyword in call.keywords
    )


class NoWindowTest(unittest.TestCase):
    def test_windows_gets_a_console_without_a_window(self) -> None:
        with mock.patch.object(sys, "platform", "win32"):
            self.assertEqual(processes.no_window(), {"creationflags": 0x08000000})

    def test_other_systems_get_nothing(self) -> None:
        for platform in ("darwin", "linux"):
            with mock.patch.object(sys, "platform", platform):
                self.assertEqual(processes.no_window(), {})

    def test_every_program_the_sidecar_starts_has_no_window(self) -> None:
        starts: list[str] = []
        missing: list[str] = []
        for source in sorted(PACKAGE.rglob("*.py")):
            tree = ast.parse(source.read_text(encoding="utf-8"))
            where = source.relative_to(PACKAGE)
            for node in ast.walk(tree):
                # Popen or run imported by name would hide from this check.
                if isinstance(node, ast.ImportFrom) and node.module == "subprocess":
                    missing.append(f"{where}:{node.lineno} imports from subprocess")
            for call in _starts(tree):
                starts.append(f"{where}:{call.lineno}")
                if not _without_window(call):
                    missing.append(f"{where}:{call.lineno}")
        self.assertIn("exiftool.py", " ".join(starts))  # it finds them
        self.assertEqual(missing, [])


@unittest.skipUnless(sys.platform == "win32", "only Windows hands a program every inheritable handle")
class InheritedPipesTest(unittest.TestCase):
    """The pipe stands for the one Chromium gives its graphics process: held by a
    sidecar, the app never learns that process has ended (e2e/248-gpu-lost)."""

    def _started_with_a_pipe(self, *args: str) -> tuple[subprocess.Popen, threading.Thread]:
        """`python args`, started as Node starts it, and a thread that ends once
        nobody holds the pipe that could be inherited meanwhile."""
        reads, writes = os.pipe()
        os.set_inheritable(writes, True)
        # A venv's python.exe starts the real one and would hold the pipe itself.
        python = getattr(sys, "_base_executable", sys.executable)
        env = {**os.environ, "__PYVENV_LAUNCHER__": sys.executable} if python != sys.executable else None
        child = subprocess.Popen([python, *args], stdin=subprocess.PIPE, stdout=subprocess.PIPE, close_fds=False, env=env)
        os.close(writes)

        def read_to_the_end() -> None:
            os.read(reads, 1)
            os.close(reads)

        closed = threading.Thread(target=read_to_the_end, daemon=True)
        closed.start()

        def end() -> None:
            child.kill()
            child.communicate()
            closed.join(10)

        self.addCleanup(end)
        return child, closed

    def test_a_program_is_given_it(self) -> None:
        child, closed = self._started_with_a_pipe("-c", "print('started', flush=True); input()")
        self.assertEqual(child.stdout.readline().strip(), b"started")
        closed.join(1)
        self.assertTrue(closed.is_alive())

    def test_the_sidecar_lets_go_of_it_and_answers(self) -> None:
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
            child, closed = self._started_with_a_pipe("-m", "media_workspace", "--catalog", str(Path(tmp) / "a.afcatalog"), "serve")
            self.assertTrue(json.loads(child.stdout.readline())["ready"])
            closed.join(10)
            self.assertFalse(closed.is_alive(), "the sidecar still holds the pipe")
            child.stdin.write(json.dumps({"id": 1, "argv": ["summary"]}).encode() + b"\n")
            child.stdin.flush()
            self.assertEqual(json.loads(child.stdout.readline())["code"], 0)


if __name__ == "__main__":
    unittest.main()
