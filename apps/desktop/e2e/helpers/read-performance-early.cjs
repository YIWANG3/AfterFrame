// Run in the main process before the app (launchApp's mainPreload): globalThis.performance
// read while Node loads its module (perf_hooks). A debugger's or Playwright's message can
// come at that moment; here one always does. Whatever loads the module does it as main.js
// first requires something: only what main.js did before that can have been in time.
const Module = require("node:module");
const { Session } = require("node:inspector");

// The app takes what it was started with for photos to open.
process.argv.splice(process.argv.indexOf(__filename) - 1, 2);

const session = new Session();
session.connect();
session.on("Debugger.paused", () => {
  globalThis.performanceHalfWay = typeof globalThis.performance;
  session.post("Debugger.disable");
});
session.post("Debugger.enable");
session.post("Debugger.setBreakpointByUrl", { url: "node:perf_hooks", lineNumber: 0 });

const load = Module._load;
Module._load = function first(request, parent, ...rest) {
  if (/[\\/]electron[\\/]main\.js$/.test(parent?.filename)) {
    Module._load = load;
    require("node:perf_hooks");
  }
  return load.call(this, request, parent, ...rest);
};
