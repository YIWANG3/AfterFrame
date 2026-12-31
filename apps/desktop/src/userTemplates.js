// The user's frame templates are one list in one file, written whole, and changed from the
// editor and from Settings. So a change is made to the list as it is then, and is on its way
// before the next is made. The main process answers with what it was sent last, also while
// that waits to be written (electron/settingsStore.js).

import api from "./api";

let sent = Promise.resolve();

// Answers the list as it was saved. One that can't be read is not written over.
export async function changeUserTemplates(change) {
  const sending = sent.then(async () => {
    const next = change(await api.listFrameTemplates());
    return { next, saving: api.saveFrameTemplates(next) };
  });
  sent = sending.catch(() => {});
  const { next, saving } = await sending;
  const saved = await saving;
  return Array.isArray(saved) ? saved : next;
}
