// Soft proofing (docs/soft-proof-design.md): the printer profiles on this
// computer, a copy of one the user picks, and one as the table the lightbox
// draws the photo with. The sidecar reads the profiles (proofing.py); the page
// is given an id for each, never a path. What goes wrong comes back as
// { problem } (missing, not_printer, gray, unreadable).

const os = require("node:os");
const path = require("node:path");

// Where printer drivers and paper makers' installers put them. Read in place.
// AFTERFRAME_PROOF_FOLDERS replaces them ("" for none), for the e2e specs.
function systemFolders({ platform = process.platform, env = process.env, home = os.homedir() } = {}) {
  if (env.AFTERFRAME_PROOF_FOLDERS !== undefined) return env.AFTERFRAME_PROOF_FOLDERS.split(path.delimiter).filter(Boolean);
  if (platform === "darwin") {
    return ["/Library/ColorSync/Profiles", path.join(home, "Library/ColorSync/Profiles"), "/Library/Printers"];
  }
  if (platform === "win32") return [path.win32.join(env.SystemRoot || "C:\\Windows", "System32", "spool", "drivers", "color")];
  return [];
}

function register({ app, ipcMain, commands, dialogs, platform, t, folders = systemFolders({ platform }) }) {
  const imported = path.join(app.getPath("userData"), "afterframe", "proof-profiles");
  let paths = new Map(); // id -> where it was when last listed

  async function list() {
    const rows = await commands.proofProfiles({ imported, folders });
    paths = new Map(rows.map((row) => [row.id, row.path]));
    return rows.map(({ id, name, source, space }) => ({ id, name, source, space }));
  }

  ipcMain.handle("app:proof-profiles", () => list());

  ipcMain.handle("app:proof-import", async (event) => {
    const picked = await dialogs.showOpenDialogFor(event, {
      title: t()("dialog.proofProfileTitle"),
      properties: ["openFile"],
      filters: [{ name: "ICC", extensions: ["icc", "icm"] }],
    });
    if (picked.canceled || !picked.filePaths[0]) return null;
    return commands.proofImport({ source: picked.filePaths[0], imported });
  });

  // { id, intent: "relative" | "perceptual", paper } → { size, table }
  ipcMain.handle("app:proof-table", async (_event, { id, intent, paper } = {}) => {
    const listed = paths.has(String(id));
    if (!listed) await list();
    const ask = () => {
      const file = paths.get(String(id));
      return file
        ? commands.proofTable({ id: String(id), path: file, intent: intent === "perceptual" ? "perceptual" : "relative", paper: !!paper })
        : { problem: "missing" };
    };
    let answer = await ask();
    // It may be somewhere else since the list was made: a driver was updated.
    if (answer.problem === "missing" && listed) {
      await list();
      answer = await ask();
    }
    return answer.problem ? answer : { size: answer.size, table: new Uint8Array(Buffer.from(answer.table, "base64")) };
  });
}

module.exports = { register, systemFolders };
