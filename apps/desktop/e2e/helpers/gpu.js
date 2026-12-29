// The app's graphics process: which it is, and stopping it dead without ending it.
const { execFileSync } = require("node:child_process");

const gpuPid = (app) => app.evaluate(({ app: electronApp }) => electronApp.getAppMetrics().find((m) => m.type === "GPU")?.pid ?? null);

const SUSPEND = (pid) => `Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class N { [DllImport("ntdll.dll")] public static extern int NtSuspendProcess(IntPtr h); }'; exit [N]::NtSuspendProcess((Get-Process -Id ${pid}).Handle)`;
function stopGpu(pid) {
  if (process.platform === "win32") execFileSync("powershell.exe", ["-NoProfile", "-Command", SUSPEND(pid)], { windowsHide: true });
  else process.kill(pid, "SIGSTOP");
}

module.exports = { gpuPid, stopGpu };
