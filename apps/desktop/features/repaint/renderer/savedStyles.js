// The user's repaint styles are one list in one file, written whole. So a change is made to the
// list as it is saved, one change at a time: what the panel shows can be the built-in ones,
// where the user's couldn't be read.

import api from "../../../src/api";

let last = Promise.resolve();

// Answers the list as it was saved; `builtIn` is what it starts from where none is saved yet.
// One that can't be read is not written over: it rejects, and nothing is changed.
export function changeSavedStyles(change, builtIn) {
  const changing = last.then(async () => {
    const saved = await api.getAiStyles();
    const next = change(Array.isArray(saved) ? saved : builtIn);
    await api.saveAiStyles(next);
    return next;
  });
  last = changing.catch(() => {});
  return changing;
}
