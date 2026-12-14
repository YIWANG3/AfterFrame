const { execFileSync } = require("node:child_process");

// While the app runs, its sidecar opens and closes the catalog on every request
// (writing on many), and the last connection to close checkpoints the WAL under
// an exclusive lock. A sqlite3 that meets a lock fails at once with "database is
// locked" unless it has a busy timeout: 75-paging-drift's mid-test cloneAssets
// did on CI (2026-12-14), as 05, 38 and 97 had, one call at a time, before.
// So every sqlite3 an e2e spec or helper runs goes through here and waits.
const BUSY_TIMEOUT_MS = 10_000;

/**
 * Runs `sql` against the database at `db` with the sqlite3 shell, waiting out
 * a lock for up to BUSY_TIMEOUT_MS, and returns what it printed, trimmed. The
 * SQL goes in on stdin: hundreds of statements make a command line longer than
 * Windows takes (32K). -bail stops at the first error, which throws.
 * @param {string} db - the database file, e.g. path.join(catalogDir, "catalog.sqlite3")
 * @param {string} sql
 * @param {{ separator?: string }} [opts] - the column separator, e.g. "\t"
 * @returns {string}
 */
function sqlite(db, sql, { separator } = {}) {
  const args = ["-bail", "-cmd", `.timeout ${BUSY_TIMEOUT_MS}`, ...(separator ? ["-separator", separator] : []), db];
  return execFileSync("sqlite3", args, { input: sql }).toString().trim();
}

module.exports = { sqlite, BUSY_TIMEOUT_MS };
