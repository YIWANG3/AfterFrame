// A CSV lists the selected gallery entries. Only a native save dialog can
// choose the destination, and the file contains no parent directories.
const fs = require("node:fs");
const path = require("node:path");
const { writeOver } = require("./atomicReplace");

function textCell(value) {
  // Quoting alone doesn't stop a spreadsheet evaluating a formula. Check
  // past whitespace and invisible prefixes, including a second BOM.
  const protect = /^(?:[\t\r\n]|[\s\p{Cc}\p{Cf}]*[=+@＝＋＠－-])/u.test(value);
  return `"${protect ? "'" : ""}${value.replaceAll('"', '""')}"`;
}

function pickListCsv({ headings, flags, rows }) {
  const lines = [headings.map(textCell).join(",")];
  for (const { file, rating, flag } of rows) {
    // A catalog may have come from the other platform. Backslashes in
    // absolute POSIX file names are literal characters.
    const name = (file.startsWith("/") ? path.posix : path.win32).basename(file);
    const stars = Number.isInteger(rating) && rating >= 1 && rating <= 5 ? rating : 0;
    const label = flag === 1 ? flags.pick : flag === -1 ? flags.reject : flags.none;
    lines.push(`${textCell(name)},${stars},${textCell(label)}`);
  }
  // A UTF-8 BOM lets Excel open Chinese filenames without an import step.
  return Buffer.from(`\uFEFF${lines.join("\r\n")}\r\n`);
}

async function savePickList(request, showSaveDialog) {
  const { title, defaultName, rows } = request;
  if (!Array.isArray(rows) || !rows.length) throw new Error("Empty selection");
  const { canceled, filePath } = await showSaveDialog({
    title,
    defaultPath: path.basename(defaultName),
    filters: [{ name: title, extensions: ["csv"] }],
  });
  if (canceled || !filePath) return "cancelled";

  // Never silently append an extension after the panel's overwrite prompt.
  // writeOver keeps a link from redirecting the export to an original.
  if (path.extname(filePath).toLowerCase() !== ".csv") return "invalidTarget";
  const bytes = pickListCsv(request);
  try {
    await writeOver(filePath, (temp) => fs.promises.writeFile(temp, bytes), { bytes: bytes.length });
  } catch (error) {
    if (error.code === "ELINK") return "invalidTarget";
    throw error;
  }
  return "saved";
}

module.exports = { pickListCsv, savePickList };
