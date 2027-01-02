// A gesture of the mouse, judged only where the window kept the system's focus.
//
// Where another window takes the focus while the button is down (a spec beside this one
// starting its app), Windows ends the drag: the slider loses the pointer and stays where it
// had come to, 30 of 89 (GitHub's Windows, 2027-01-01; a plain input of type range does too).
// The page is not told, Playwright has it believe that it is focused: the app's main process
// is. That says nothing of the app, so such a go counts for nothing, and the whole of it runs
// again. What fails with the focus kept fails at once.

const GOES = 3;

/**
 * `part`: the gesture and all that is expected of it, from the start. `reset`: puts the app
 * back to where `part` begins, from wherever it was left.
 */
async function keepingFocus({ app, window }, part, reset) {
  const win = await app.browserWindow(window);
  const blurs = await win.evaluateHandle((w) => {
    const seen = { times: 0 };
    const onBlur = () => { seen.times += 1; };
    w.on("blur", onBlur);
    seen.stop = () => w.off("blur", onBlur);
    return seen;
  });
  try {
    for (let go = 1; ; go += 1) {
      try {
        await part();
        return;
      } catch (error) {
        // With the app gone there is nothing to ask: what was thrown says so.
        const lost = await blurs.evaluate((seen) => seen.times).catch(() => 0);
        if (!lost || go === GOES) throw error;
        console.log(`[focus] another window took the focus in go ${go} of ${GOES}, which ended with: ${error.message}`);
      }
      await reset();
      await blurs.evaluate((seen) => { seen.times = 0; });
    }
  } finally {
    await blurs.evaluate((seen) => seen.stop()).catch(() => {});
  }
}

module.exports = { keepingFocus };
