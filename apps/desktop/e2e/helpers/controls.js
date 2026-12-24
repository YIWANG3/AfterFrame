const { expect } = require("@playwright/test");

// Read the paint after transitions finish. A hover transition begins at
// the resting colour, so an immediate equality check can miss a regression.
async function settledFill(button) {
  await expect.poll(() => button.evaluate((el) => el.getAnimations().length)).toBe(0);
  return button.evaluate((el) => getComputedStyle(el).backgroundColor);
}

async function expectActiveOnHover(button) {
  const active = await settledFill(button);
  expect(active).not.toBe("rgba(0, 0, 0, 0)");
  await button.hover();
  expect(await settledFill(button)).toBe(active);
  return active;
}

module.exports = { expectActiveOnHover, settledFill };
