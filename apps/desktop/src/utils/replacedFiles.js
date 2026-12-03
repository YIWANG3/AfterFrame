// Files written anew under the path they had: a photo the editor overwrote, and
// its previews. Chromium keeps the pictures it has shown and gives them again
// for the same media:// URL, without asking for the file, so from then on their
// URLs carry how often that happened (utils/format.js localFileUrl).

const counts = new Map();

/** These files have new content. */
export function filesReplaced(paths) {
  for (const path of new Set(paths)) {
    if (path) counts.set(path, (counts.get(path) ?? 0) + 1);
  }
}

/** How often this file got new content since the app started: 0 for most. */
export function timesReplaced(path) {
  return counts.get(path) ?? 0;
}
