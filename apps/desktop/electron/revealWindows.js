// Windows: show files in File Explorer with every one of them selected
// (#503), one photo's as well as several. Electron's shell.showItemInFolder
// selects one file; SHOpenFolderAndSelectItems, which it calls, takes a
// folder and any number of its files. This calls it once per folder, from
// Windows PowerShell with Add-Type (the P/Invoke below), so it needs nothing
// built for Windows.
//
// Measured on GitHub's Windows Server 2022 and 2025 runners (a desktop
// session with Explorer running; 2025's Explorer is Windows 11's), reading
// every window's folder and selection back through Shell.Application: A with
// a1 a3, B with b1 b2, C with c1 open three windows, exactly those files
// selected in each; a window already showing the folder is reused and its
// selection replaced. The answer comes 1 to 1.4 s after the spawn for those
// three folders (0.5 to 0.6 s for one), 2 to 4.5 s the first time on a
// machine ("Preparing modules for first use"); Add-Type is 0.15 s of it. A
// Node-API addon making the same calls took 0.6 to 0.9 s, all of it on the
// thread that called it, and needed MSVC in every Windows build (node-gyp 11
// didn't find the 2025 runner's Visual Studio).
//
// After its calls the script stays until every window shows its files
// selected (LINGER_MS at most), and calls again for a window that is up
// without them. On Server 2025 the first window Explorer opens for a folder
// loses the selection: nothing selected, or only the files it had listed
// (268 of 300). Electron's showItemInFolder does the same with its one file,
// so one photo comes here too. Called again 1.5 s later, the window has them
// all: on four fresh runners, 64 of 64 right, every folder's first visit
// taking a second call and no later one. Server 2022's Explorer selected them
// all the first time.
//
// The folders and files go as base64 JSON on stdin: ASCII whatever the
// console code page, and no limit to how many (a command line holds 32,767
// characters, a few hundred paths in an encoded command). The answer line is
// "refused:" and the indices of the folders Explorer refused.
//
// SHOpenFolderAndSelectItems needs COM on the calling thread: powershell.exe
// runs its script on an STA thread. It's a process of its own, so a folder on
// a network drive that doesn't answer holds up PowerShell, not the app.

const { spawnSafely } = require("./spawnSafely");

// Until the answer line; the wait for the windows after it is LINGER_MS.
const TIMEOUT_MS = 15_000;
const LINGER_MS = 10_000;
// A folder whose window is up without all its files selected this long after
// its call is called again, up to MAX_CALLS calls in all.
const RECALL_AFTER_MS = 1_500;
const MAX_CALLS = 3;

// $ProgressPreference: else the first run on a machine writes its "Preparing
// modules" progress to stderr, which would be the error message.
const SCRIPT = `$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$data = ConvertFrom-Json ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd().Trim())))
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class AfterFrameReveal {
  [DllImport("shell32.dll", CharSet = CharSet.Unicode)] static extern IntPtr ILCreateFromPathW(string path);
  [DllImport("shell32.dll")] static extern void ILFree(IntPtr pidl);
  [DllImport("shell32.dll")] static extern int SHOpenFolderAndSelectItems(IntPtr folder, uint count, IntPtr[] items, uint flags);
  public static int Select(string folder, string[] files) {
    IntPtr dir = ILCreateFromPathW(folder);
    if (dir == IntPtr.Zero) return -1;
    List<IntPtr> items = new List<IntPtr>();
    try {
      foreach (string file in files) { IntPtr item = ILCreateFromPathW(file); if (item != IntPtr.Zero) items.Add(item); }
      if (items.Count == 0) return -2;
      return SHOpenFolderAndSelectItems(dir, (uint)items.Count, items.ToArray(), 0);
    } finally {
      foreach (IntPtr item in items) ILFree(item);
      ILFree(dir);
    }
  }
}
'@
$failed = @()
$waiting = @()
for ($i = 0; $i -lt $data.groups.Count; $i++) {
  $group = $data.groups[$i]
  if ([AfterFrameReveal]::Select([string]$group.folder, [string[]]@($group.files)) -ne 0) { $failed += $i } else { $waiting += $group }
}
[Console]::Out.WriteLine("refused:" + ($failed -join ','))
[Console]::Out.Flush()
$shell = New-Object -ComObject Shell.Application
$watch = [Diagnostics.Stopwatch]::StartNew()
foreach ($group in $waiting) { $group | Add-Member -NotePropertyName calledAt -NotePropertyValue 0; $group | Add-Member -NotePropertyName calls -NotePropertyValue 1 }
while ($waiting.Count -gt 0 -and $watch.ElapsedMilliseconds -lt ${LINGER_MS}) {
  Start-Sleep -Milliseconds 100
  $windows = @($shell.Windows())
  $still = @()
  foreach ($group in $waiting) {
    $shown = -1
    foreach ($w in $windows) { try { if ([string]$w.Document.Folder.Self.Path -ieq [string]$group.folder) { $shown = [Math]::Max($shown, $w.Document.SelectedItems().Count) } } catch { } }
    if ($shown -ge @($group.files).Count) { continue }
    if ($shown -ge 0 -and $group.calls -lt ${MAX_CALLS} -and ($watch.ElapsedMilliseconds - $group.calledAt) -ge ${RECALL_AFTER_MS}) {
      [void][AfterFrameReveal]::Select([string]$group.folder, [string[]]@($group.files))
      $group.calls++
      $group.calledAt = $watch.ElapsedMilliseconds
    }
    $still += $group
  }
  $waiting = $still
}`;

function explorerCommand() {
  return ["powershell.exe", ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-EncodedCommand", Buffer.from(SCRIPT, "utf16le").toString("base64")]];
}

// → the indices of `groups` Explorer refused, as soon as the script has made
// its calls (it stays on alone until the windows show the selection). Rejects
// when PowerShell couldn't do it at all: not there, Add-Type blocked
// (constrained language mode), or no answer in TIMEOUT_MS.
function selectInExplorer(groups, { spawn = require("node:child_process").spawn, timeoutMs = TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    const [command, args] = explorerCommand();
    let child;
    try {
      // windowsHide: without it a console window flashes up while PowerShell runs.
      child = spawnSafely(spawn, command, args, { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    } catch (err) {
      reject(err);
      return;
    }
    let stdout = "";
    let stderr = "";
    let settled = false;
    const settle = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };
    const timer = setTimeout(() => {
      try { child.kill(); } catch { /* already gone */ }
      settle(reject, new Error(`${command} timed out`));
    }, timeoutMs);
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
      const answer = /^refused:([^\r\n]*)\r?\n/m.exec(stdout);
      if (answer) settle(resolve, answer[1].split(",").filter(Boolean).map(Number).filter((i) => Number.isInteger(i) && i >= 0 && i < groups.length));
    });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", (err) => settle(reject, err));
    child.on("close", (code) => {
      settle(reject, new Error(`${command} exited ${code} without an answer: ${stderr.trim() || stdout.trim()}`));
    });
    child.stdin.on("error", () => { /* the close above says what happened */ });
    child.stdin.end(Buffer.from(JSON.stringify({ groups }), "utf8").toString("base64"));
  });
}

module.exports = { selectInExplorer, explorerCommand, SCRIPT, LINGER_MS, RECALL_AFTER_MS, MAX_CALLS };
