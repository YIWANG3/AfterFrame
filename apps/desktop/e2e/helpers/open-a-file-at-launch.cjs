// Run in the main process before the app (launchApp's mainPreload): the app is
// started with the photo AFTERFRAME_E2E_OPEN names, as from Finder's Open With.
const { app } = require("electron");

// The app takes what it was started with for photos to open.
process.argv.splice(process.argv.indexOf(__filename) - 1, 2);

app.once("ready", () => app.emit("open-file", { preventDefault() {} }, process.env.AFTERFRAME_E2E_OPEN));
