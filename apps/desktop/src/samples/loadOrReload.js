// A lazy chunk's import. A tab left open across a redeploy asks for a file the
// site no longer has: reload the page once, for the new page that names the new
// file. If that did not help, or there is no network (a reload would leave the
// browser's own error page), the error is the caller's.

const KEY = "afterframe:reloaded-for-chunk";

export async function loadOrReload(load) {
  let module;
  try {
    module = await load();
  } catch (error) {
    if (!navigator.onLine || !firstTime()) throw error;
    window.location.reload();
    return new Promise(() => {}); // the page is going away
  }
  try { sessionStorage.removeItem(KEY); } catch { /* storage is blocked */ }
  return module;
}

// Whether the page has not been reloaded for this yet. Without storage there
// is no telling, so it counts as reloaded.
function firstTime() {
  try {
    if (sessionStorage.getItem(KEY)) return false;
    sessionStorage.setItem(KEY, "1");
    return true;
  } catch {
    return false;
  }
}
