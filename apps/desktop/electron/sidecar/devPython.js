// The Python that runs the sidecar in development and in the E2E specs. An
// installed app has a sidecar of its own (transport.js) and none of this.

const fs = require("node:fs");
const path = require("node:path");

// The interpreter's name. Windows has no python3 of its own: the name
// resolves to the Microsoft Store stub, so use python there.
// AFTERFRAME_PYTHON overrides it (a venv, a specific version).
function devPython(platform, env = process.env) {
  return env.AFTERFRAME_PYTHON || (platform === "win32" ? "python" : "python3");
}

// Where Windows finds `name`: the first on the PATH. lstat, because the
// Microsoft Store's stub is a link that can't be followed, and it counts.
function onPath(name, env, files) {
  const { isAbsolute, extname, join } = path.win32;
  if (isAbsolute(name)) return name;
  const file = extname(name) ? name : `${name}.exe`;
  const key = Object.keys(env).find((item) => item.toUpperCase() === "PATH");
  for (const dir of (env[key] || "").split(";").filter(Boolean)) {
    const full = join(dir.replaceAll('"', ""), file);
    try { files.lstatSync(full); return full; } catch { /* the next one */ }
  }
  return null;
}

// What to start for it: { cmd, env }, `env` on top of the process's own.
//
// On Windows a venv's python.exe is only a launcher, which starts the real
// interpreter as a second process. A job runs detached, so its launcher has
// no console to hand on, and Windows 11 opens one for the second process, in
// Windows Terminal, hidden or not. Each took up to 2.4 s to open on the
// Windows PC, one after another, and the Terminal kept something of every
// one: 6 GB after a day of CI, with jobs still at "Queued" when the specs
// needed them done. So the real interpreter is started directly, told of the
// venv the way the launcher tells it (and multiprocessing, for its children).
function devPythonLaunch(platform, env = process.env, files = fs) {
  const cmd = devPython(platform, env);
  const asNamed = { cmd, env: {} };
  if (platform !== "win32") return asNamed;
  const { dirname, join } = path.win32;
  try {
    const launcher = onPath(cmd, env, files);
    if (!launcher) return asNamed;
    const config = files.readFileSync(join(dirname(dirname(launcher)), "pyvenv.cfg"), "utf8");
    const home = /^\s*home\s*=\s*(.+?)\s*$/im.exec(config)?.[1];
    if (!home) return asNamed;
    const python = join(home, "python.exe");
    files.lstatSync(python);
    return { cmd: python, env: { __PYVENV_LAUNCHER__: launcher } };
  } catch { // no pyvenv.cfg: not a venv
    return asNamed;
  }
}

module.exports = { devPython, devPythonLaunch };
