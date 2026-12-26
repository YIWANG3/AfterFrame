// An input method composing in the editor's text (CDP's Input.imeSetComposition), judged only
// where the window kept the system's focus while it did.
//
// Where another window takes the focus between two letters, the system ends the composition by
// putting in what there is of it, and the next letters begin a new one: "Hellonni" for
// "Helloni" (185's 23 on GitHub's Windows, 2026-12-25). That is the system's own way, and says
// nothing of the app: such a go is not looked at, whatever came of it, and the text is put in
// anew and composed in again.

const { expect } = require("@playwright/test");

const GOES = 3;
const EDITOR = "[data-text-editor]";

/**
 * Runs `part`, which puts the text in, composes in it and judges what came of it. What it
 * throws is thrown at once, and nothing is tried again, but where the window lost the focus
 * from the first letter composed on: then `part` runs again from its start, GOES times at the
 * most. So the text it composes in is put in in `part`, and what it is compared with is read
 * there.
 *
 * `part(ime)`:
 *   ime.compose(text, more)  the letters composed so far, the caret after them; `more`: CDP's
 *                            other fields
 *   ime.put(text)            the words chosen, put in for them
 *   ime.cancel()             all of them taken back
 *   ime.cdp                  the session, for the keys an input method takes
 */
async function withIme({ app, window }, part) {
  const cdp = await window.context().newCDPSession(window);
  const win = await app.browserWindow(window);
  // In the main process: it hears of the focus on the thread that ends the composition, so
  // before anything the page shows of that is read.
  const watch = await win.evaluateHandle((w) => {
    const seen = { composed: false, taken: false };
    const onBlur = () => { if (seen.composed) seen.taken = true; };
    w.on("blur", onBlur);
    seen.stop = () => w.off("blur", onBlur);
    return seen;
  });
  let composed = false;
  const set = (text, more) => cdp.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length, ...more });
  const ime = {
    cdp,
    compose: async (text, more) => {
      // Once a go, not at each letter: they come as close together as they can.
      if (!composed) await watch.evaluate((seen) => { seen.composed = true; });
      composed = true;
      await set(text, more);
    },
    put: (text) => cdp.send("Input.insertText", { text }),
    cancel: () => set(""),
  };
  try {
    for (let go = 1; ; go += 1) {
      let thrown = null;
      try {
        await part(ime);
      } catch (error) {
        thrown = { error };
      }
      composed = false;
      // With the app gone there is nothing to ask: what was thrown says so.
      const taken = await watch.evaluate((seen) => {
        const { taken: was } = seen;
        Object.assign(seen, { composed: false, taken: false });
        return was;
      }).catch(() => false);
      if (!taken) {
        if (thrown) throw thrown.error;
        return;
      }
      if (go === GOES) throw new Error(`Another window took the focus while an input method composed, in each of ${GOES} goes: what it composed could not be judged`, { cause: thrown?.error });
      console.log(`[ime] another window took the focus while an input method composed: go ${go + 1} of ${GOES}`);
      // The editor left with the words it was entered with, for `part` to begin as it began.
      if (await window.locator(EDITOR).count()) {
        await set("");
        await window.keyboard.press("Escape");
        await expect(window.locator(EDITOR)).toHaveCount(0);
      }
    }
  } finally {
    await watch.evaluate((seen) => seen.stop()).catch(() => {});
    await cdp.detach().catch(() => {});
  }
}

module.exports = { withIme };
