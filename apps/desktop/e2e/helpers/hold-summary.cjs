// Run in the main process before the app (launchApp's mainPreload): what the library holds is
// not answered before globalThis.answerSummary() is called, as it is while a large library is
// upgraded or put right.
const { ipcMain } = require("electron");

// The app takes what it was started with for photos to open.
process.argv.splice(process.argv.indexOf(__filename) - 1, 2);

const asked = new Promise((resolve) => { globalThis.answerSummary = resolve; });
const handle = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (channel, answer) => handle(channel, channel !== "workspace:summary" ? answer : async (...args) => {
  await asked;
  return answer(...args);
});
