// The main process's look at an original: a file the user imported, often on
// a network share, where one stat takes seconds while the link is busy. It
// never looks synchronously: a synchronous stat stops the main process's event
// loop, and with it every request of the renderer's, a click on another photo
// included (docs/review/2026-12-05-前后台资源争用梳理.md, B12: hovering a video
// on a share froze the app for up to 4.4 s). These go to libuv's threads.
//
// AFTERFRAME_E2E_SOURCE_STAT_DELAY_MS, for the end-to-end specs only (unset in
// the app), makes each look at a file on a removable or network volume that
// slow, as the sidecar's (source_presence.py): a busy share.

const fs = require("node:fs");

// Whether a path is on a removable or network volume, from the path alone, as
// source_presence.volume_root has it on macOS and Windows.
function onOtherVolume(file, systemDrive = process.env.SystemDrive || "C:") {
  const value = String(file || "");
  if (/^\/Volumes\/[^/]+\/./.test(value) || value.startsWith("\\\\")) return true;
  const drive = /^([A-Za-z]):/.exec(value);
  return Boolean(drive) && `${drive[1]}:`.toUpperCase() !== systemDrive.toUpperCase();
}

function e2eDelay(file) {
  const ms = Number(process.env.AFTERFRAME_E2E_SOURCE_STAT_DELAY_MS) || 0;
  if (ms <= 0 || !onOtherVolume(file)) return null;
  return new Promise((resolve) => { setTimeout(resolve, ms); });
}

// fs.promises.stat, rejecting as it does.
async function stat(file) {
  await e2eDelay(file);
  return fs.promises.stat(file);
}

// The stat, or null when the file can't be read (gone, a share not there).
async function statOrNull(file) {
  try {
    return await stat(file);
  } catch {
    return null;
  }
}

async function exists(file) {
  return Boolean(await statOrNull(file));
}

async function isFile(file) {
  return Boolean((await statOrNull(file))?.isFile());
}

async function isDirectory(file) {
  return Boolean((await statOrNull(file))?.isDirectory());
}

// fs.promises.readdir, rejecting as it does.
async function readdir(dir, options) {
  await e2eDelay(dir);
  return fs.promises.readdir(dir, options);
}

// fs.promises.realpath (realpath(3), as fs.realpathSync.native), rejecting as it does.
async function realpath(file) {
  await e2eDelay(file);
  return fs.promises.realpath(file);
}

module.exports = { stat, statOrNull, exists, isFile, isDirectory, readdir, realpath, onOtherVolume };
