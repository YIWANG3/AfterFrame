// Leaves the window to the mouse Playwright sends it.
//
// On Windows a drag ended halfway, the button still down, where a window came up over the real
// pointer (a spec beside this one starting its app, whether it took the focus or not) or the
// real pointer moved: the system tells the window under it that the mouse is there or gone with
// no button down, and the page takes the pointer from what is dragged. What Playwright sends
// goes to the page itself and still arrives.
async function ignoreRealMouse({ app, window }) {
  const win = await app.browserWindow(window);
  await win.evaluate((w) => w.setIgnoreMouseEvents(true));
}

module.exports = { ignoreRealMouse };
