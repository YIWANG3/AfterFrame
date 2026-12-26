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
// How long (ms) after the system ended a composition the window's blur may still come: 32 at the
// most in 160 goes the focus was taken in, on a Mac and on Windows.
const LATE = 100;

/**
 * Runs `part`, which puts the text in, composes in it and judges what came of it. What it
 * throws is thrown at once, and nothing is tried again, but where the window lost the focus
 * during a composition of its: then `part` runs again from its start, GOES times at the most.
 * So the text it composes in is put in in `part`, and what it is compared with is read there.
 * A composition goes from its first letter to `put` or `cancel` (to the end of `part` with
 * neither). The focus lost before one or after it does it no harm, and is no reason.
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
  // When the window lost the focus, by the clock, which reads the same in the app's main process
  // and here. Looked at once a go is over: asking between two words would hold the second one up,
  // and they come as close together as they can.
  const blurs = await win.evaluateHandle((w) => {
    const seen = { at: [] };
    const onBlur = () => seen.at.push(Date.now());
    w.on("blur", onBlur);
    seen.stop = () => w.off("blur", onBlur);
    return seen;
  });
  let compositions = []; // this go's, { from, to }
  const set = (text, more) => cdp.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length, ...more });
  const composing = () => compositions.at(-1)?.to === Infinity;
  const over = () => { if (composing()) compositions.at(-1).to = Date.now(); };
  const ime = {
    cdp,
    compose: async (text, more) => {
      if (!composing()) compositions.push({ from: Date.now(), to: Infinity });
      await set(text, more);
    },
    put: async (text) => {
      await cdp.send("Input.insertText", { text });
      over();
    },
    cancel: async () => {
      await set("");
      over();
    },
  };
  try {
    for (let go = 1; ; go += 1) {
      compositions = [];
      let thrown = null;
      try {
        await part(ime);
      } catch (error) {
        thrown = { error };
      }
      // With the app gone there is nothing to ask: what was thrown says so.
      const lost = await blurs.evaluate((seen) => seen.at.splice(0)).catch(() => []);
      if (!lost.some((at) => compositions.some(({ from, to }) => at >= from && at <= to + LATE))) {
        if (thrown) throw thrown.error;
        return;
      }
      if (go === GOES) throw new Error(`Another window took the focus while an input method composed, in each of ${GOES} goes: what it composed could not be judged`, { cause: thrown?.error });
      console.log(`[ime] another window took the focus while an input method composed: go ${go + 1} of ${GOES}${thrown ? `. The one before it: ${thrown.error.message}` : ""}`);
      // The editor left with the words it was entered with, for `part` to begin as it began.
      if (await window.locator(EDITOR).count()) {
        await set("");
        await window.keyboard.press("Escape");
        await expect(window.locator(EDITOR)).toHaveCount(0);
      }
    }
  } finally {
    await blurs.evaluate((seen) => seen.stop()).catch(() => {});
    await cdp.detach().catch(() => {});
  }
}

module.exports = { withIme };
