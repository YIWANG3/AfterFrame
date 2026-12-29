// The lightbox's bars, unpinned (its default), stay out of sight until the
// pointer comes near them, and while hidden they take no clicks. Playwright's
// click checks what is under the point before it moves the mouse, so a click
// on a hidden control would wait on the photo forever. Move the pointer onto
// the control first, as a user's hand does, and the bars come out.

const { expect } = require("@playwright/test");

const lightbox = (window) => window.locator("[data-layer='lightbox']");

// Neither the control nor the bar it is in is on its way anywhere.
const settled = (control) => expect.poll(
  () => control.evaluate((el) => [el, el.closest("[data-lightbox-control]")]
    .every((node) => !node || node.getAnimations().every((animation) => animation.playState === "finished"))),
  { intervals: [16, 32, 50] },
).toBe(true);

async function revealLightboxControl(window, control) {
  // The filmstrip comes up from below the window as the lightbox opens: where
  // it is at first is not where it stays. Leaving proof mode can cancel a
  // hover transition on Resume, rejecting its finished promise. Check the
  // current animations so any replacement must settle before we aim, too.
  await settled(control);
  // A hidden bar waits beyond the window's edge, and comes out for a pointer
  // where it will be: aim there.
  const at = await control.evaluate((el) => {
    const { left, top, width, height } = el.getBoundingClientRect();
    const bar = el.closest("div[data-lightbox-control]");
    const away = bar ? new DOMMatrixReadOnly(getComputedStyle(bar).transform).f : 0;
    return width && height ? { x: left + width / 2, y: top + height / 2 - away } : null;
  });
  if (!at) throw new Error("the lightbox control has no box");
  await window.mouse.move(at.x, at.y);
  await expect(lightbox(window)).not.toHaveAttribute("data-lightbox-controls-hidden");
  // It slides in: only now is it where a spec may measure it.
  await settled(control);
}

async function clickLightboxControl(window, control) {
  await revealLightboxControl(window, control);
  await control.click();
}

// Pins the bars, so a spec about something else can click them without
// bringing them out first.
async function pinLightboxControls(window) {
  const pin = window.getByRole("button", { name: "Pin preview controls", includeHidden: true });
  if ((await pin.getAttribute("aria-pressed")) === "true") return;
  await clickLightboxControl(window, pin);
  await expect(pin).toHaveAttribute("aria-pressed", "true");
  await expect(lightbox(window)).not.toHaveAttribute("data-lightbox-floating");
}

module.exports = { lightbox, revealLightboxControl, clickLightboxControl, pinLightboxControls };
