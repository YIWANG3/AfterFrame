// Which photos a file's name is of, in the web version. The rule is the
// sidecar's (db/file_names.py, tested with the same tests/disk_names.json):
// "1723" is a part of a name; "IMG_1723.jpg" all of one, whatever type the
// photo's file is. A browser doesn't say what folder a file came from: of a
// path it has the name. A part is the same in wide letters and digits too,
// １７２３; all of a name is as it is written.
import { extensionOf, isImportable } from "./formats.mjs";

const folded = (name) => String(name ?? "").normalize("NFC").replace(/[A-Z]+/g, (letters) => letters.toLowerCase());
export const narrow = (text) => text.replace(/[０-９Ａ-Ｚａ-ｚ]/g, (wide) => String.fromCharCode(wide.charCodeAt(0) - 0xfee0));
const partOf = (name) => folded(narrow(String(name ?? "")));

// What a whole file is called, without its folder and extension; null for what
// is no whole file's name.
export function stemOf(name) {
  if (!isImportable(name)) return null;
  const base = name.slice(Math.max(name.lastIndexOf("/"), name.lastIndexOf("\\")) + 1);
  return base.slice(0, -extensionOf(base).length);
}

export function isNameOf(name, stem) {
  const whole = stemOf(name);
  return whole === null ? partOf(stem).includes(partOf(name)) : folded(stem) === folded(whole);
}

// The same for two names that are of the same photos: IMG_1723.jpg and
// img_1723.CR3.
export const nameMeaning = (name) => (stemOf(name) === null ? `part ${partOf(name)}` : `whole ${folded(stemOf(name))}`);
