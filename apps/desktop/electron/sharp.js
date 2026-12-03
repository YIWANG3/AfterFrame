// sharp with libvips's operation cache off. Main-process code that loads sharp
// loads it from here; main.js does so before anything else runs, and the
// setting is the whole process's, so a module that requires "sharp" itself is
// covered too.
//
// libvips remembers the last 100 operations by their arguments, and for a load
// that is the file's NAME, not its contents. A WebP opened once was answered
// from memory for as long as the app ran, whatever another program had written
// to that path since: its old size from metadata(), its old pixels in a save.
// (WebP and SVG loads are reused; JPEG, PNG, GIF, AVIF and TIFF ones are not.)
// A remembered operation also holds its file, a WebP open and a JPEG mapped
// into memory, and Windows won't rename, rewrite or delete a file that is held.
//
// cache(false), not cache({ files: 0 }): that one still reuses an SVG and still
// keeps JPEGs mapped, which it doesn't count as open. Saves, splits, thumbnails
// and the MCP's views take the same time with or without the cache.
const sharp = require("sharp");

sharp.cache(false);

module.exports = sharp;
