// Run in the main process before the app (launchApp's mainPreload): keeps the size of every icon
// the app gives the Dock in globalThis.dockIcons, and gives it to the Dock all the same. Electron
// can't be asked which icon the Dock has.
const { app } = require("electron");

// The app takes what it was started with for photos to open.
process.argv.splice(process.argv.indexOf(__filename) - 1, 2);

globalThis.dockIcons = [];
if (app.dock) {
  const setIcon = app.dock.setIcon.bind(app.dock);
  app.dock.setIcon = (icon) => {
    setIcon(icon);
    globalThis.dockIcons.push(icon.getSize());
  };
}
