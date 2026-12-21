// The lightbox's toolbar (top right): two buttons on side by side that are both on keep a gap
// between their highlights, as macOS draws two segments of a control that are both on. Their
// click areas meet; each highlight is drawn 2px in from its button's edges. Before, each
// button's highlight was the whole button, and Black and white, Info and Pin, all on, ran
// into one another as one shape (the owner's hand test of 0.5.31, 2026-12-20).
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards } = require("./helpers/app");
const { lightbox, clickLightboxControl, pinLightboxControls } = require("./helpers/lightbox");
const { captureElement } = require("./helpers/screenshot");
const { readRaw, pixelAt } = require("./helpers/pixels");

const luma = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

test("buttons on side by side that are both on keep a gap between their highlights, and their click areas meet", async () => {
  const { app, window: w, userDataDir } = await launchApp({ testName: "lightbox-tool-highlights" });
  try {
    await galleryCards(w).and(w.locator('[data-asset-type="image"]')).first().dblclick();
    await pinLightboxControls(w);
    const tools = lightbox(w).locator(".lightbox-tools");
    const button = (name) => tools.getByRole("button", { name, exact: true, includeHidden: true });
    const mono = button("Black and white preview");
    const info = lightbox(w).getByTestId("lightbox-info-toggle");
    const pin = button("Pin preview controls");
    const edit = tools.getByRole("button", { name: /^Edit/, includeHidden: true });
    await clickLightboxControl(w, mono);
    await clickLightboxControl(w, info);
    for (const on of [mono, info, pin]) await expect(on).toHaveAttribute("aria-pressed", "true");
    await expect(edit).not.toHaveAttribute("aria-pressed", "true");
    // The pointer off the toolbar (no hover highlight), and the colours' transitions done.
    await w.mouse.move(5, 300);
    await expect.poll(() => tools.evaluate((el) => [...el.querySelectorAll("button")].every((b) => b.getAnimations().length === 0))).toBe(true);

    const [box, monoBox, infoBox, pinBox, editBox] = await Promise.all([tools, mono, info, pin, edit].map((l) => l.boundingBox()));
    // The click areas meet: each button ends where the next begins.
    expect(Math.abs(infoBox.x - (monoBox.x + monoBox.width))).toBeLessThan(0.5);
    expect(Math.abs(pinBox.x - (infoBox.x + infoBox.width))).toBeLessThan(0.5);

    const png = await captureElement(app, w, tools);
    await test.info().attach("toolbar", { body: png, contentType: "image/png" });
    const raw = await readRaw(png);
    // captureElement crops the window's capture from floor(box's corner × dpr): a page point's
    // pixel in the crop, exact at a fractional ratio too.
    const dpr = await w.evaluate(() => devicePixelRatio);
    const at = (x, y) => luma(pixelAt(raw, Math.floor(x * dpr) - Math.floor(box.x * dpr), Math.floor(y * dpr) - Math.floor(box.y * dpr)));
    const middle = infoBox.y + infoBox.height / 2;
    // A highlight's level: 4px in from an on button's left edge, off its icon (16px, in the
    // middle). The toolbar's own: the same point of Edit, which is off.
    const lit = at(infoBox.x + 4, middle);
    const unlit = at(editBox.x + 4, middle);
    test.info().annotations.push({ type: "levels", description: JSON.stringify({ lit, unlit, dpr }) });
    expect(lit - unlit, "an on button's highlight is seen").toBeGreaterThan(15);
    // Where two on buttons meet, 3px above and below the middle, a css px either side: the
    // toolbar's own level, not a highlight's (before, the two circles touched there).
    for (const [left, right] of [[monoBox, infoBox], [infoBox, pinBox]]) {
      const seam = left.x + left.width;
      let brightest = 0;
      for (let dy = -3; dy <= 3; dy += 0.5) {
        for (const dx of [-1, -0.5, 0, 0.5, 1]) brightest = Math.max(brightest, at(seam + dx, middle + dy));
      }
      test.info().annotations.push({ type: "seam", description: JSON.stringify({ seam, brightest }) });
      expect(brightest, `between ${left.x} and ${right.x}: no highlight`).toBeLessThan(unlit + (lit - unlit) * 0.25);
    }

    // The keyboard's focus ring on the button's edge (no offset): 2px off its highlight, as it
    // was when the highlight was the whole button (offset 2px).
    await w.keyboard.press("Shift");
    await info.focus();
    await expect.poll(() => info.evaluate((el) => el.matches(":focus-visible"))).toBe(true);
    const ring = await info.evaluate((el) => {
      const style = getComputedStyle(el);
      return { style: style.outlineStyle, width: style.outlineWidth, offset: style.outlineOffset };
    });
    expect(ring).toEqual({ style: "solid", width: "2px", offset: "0px" });
  } finally {
    await closeApp(app, userDataDir);
  }
});
