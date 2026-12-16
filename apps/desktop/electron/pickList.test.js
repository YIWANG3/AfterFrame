const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { pickListCsv, savePickList } = require("./pickList");

const request = {
  title: "Export Selection as CSV",
  defaultName: "Selection.csv",
  headings: ["File name", "Rating", "Flag"],
  flags: { pick: "Pick", reject: "Rejected", none: "No Flag" },
  rows: [
    { file: '/A/中文, "灯"\r\n街景.jpg', rating: 5, flag: 1 },
    { file: "C:\\Shoot\\a.nef", rating: null, flag: -1 },
    { file: "/B/a.nef", rating: 1, flag: null },
    { file: "/B/fall\\winter.JPG", rating: 0, flag: 0 },
  ],
};

test("a pick list quotes text, keeps line breaks, duplicate names and the given order, and omits paths", () => {
  assert.equal(pickListCsv(request).toString(), '\uFEFF"File name","Rating","Flag"\r\n'
    + '"中文, ""灯""\r\n街景.jpg",5,"Pick"\r\n'
    + '"a.nef",0,"Rejected"\r\n'
    + '"a.nef",1,"No Flag"\r\n'
    + '"fall\\winter.JPG",0,"No Flag"\r\n');
});

test("a formula prefix stays text, including after spaces and invisible characters", () => {
  for (const prefix of ["=", "+", "-", "@", "\t", "\r", "\n", "  \t=", "\uFEFF@",
    "\u200B-", "\u00A0+", "＝", "＋", "－", "＠"]) {
    const rows = [{ file: `/trip/${prefix}1+1.jpg`, rating: "=1", flag: -2 }];
    const csv = pickListCsv({ ...request, rows }).toString();
    assert.ok(csv.endsWith(`"'${prefix}1+1.jpg",0,"No Flag"\r\n`), prefix);
  }
});

test("cancelling, omitting the extension or choosing a non-CSV target never replaces a file", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "af-picks-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const source = path.join(dir, "photo.jpg");
  const csv = path.join(dir, "list.CSV");
  fs.writeFileSync(source, "original");
  fs.writeFileSync(csv, "before");
  const save = (filePath, canceled = false) => savePickList(request, async () => ({ filePath, canceled }));
  assert.equal(await save(csv, true), "cancelled");
  assert.equal(await save(source), "invalidTarget");
  assert.equal(await save(path.join(dir, "list")), "invalidTarget");
  assert.equal(fs.readFileSync(csv, "utf8"), "before");
  if (process.platform !== "win32") {
    const link = path.join(dir, "linked.csv");
    fs.symlinkSync(source, link);
    assert.equal(await save(link), "invalidTarget");
  }
  assert.equal(fs.readFileSync(source, "utf8"), "original");
  assert.equal(await save(csv), "saved");
  assert.deepEqual(fs.readFileSync(csv), pickListCsv(request));
});
