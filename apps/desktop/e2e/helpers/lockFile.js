// A file the app's main process can't read until it is let go of, as on Windows while another
// program has it locked. Refused in the app itself: no other system locks a file so.
async function lockFile(app, file) {
  await app.evaluate((_electron, locked) => {
    const files = process.getBuiltinModule("node:fs");
    const { readFileSync } = files;
    files.readFileSync = (from, ...rest) => {
      if (from === locked) throw Object.assign(new Error("EBUSY: resource busy or locked, open"), { code: "EBUSY" });
      return readFileSync(from, ...rest);
    };
    globalThis.unlockFile = () => { files.readFileSync = readFileSync; };
  }, file);
  return () => app.evaluate(() => globalThis.unlockFile());
}

module.exports = { lockFile };
