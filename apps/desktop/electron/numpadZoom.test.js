const { test } = require("node:test");
const assert = require("node:assert/strict");
const { handleNumpadZoom } = require("./numpadZoom");

test("the number pad's + / - / 0 with the platform's modifier are the View menu's zoom; other keys pass through", () => {
  const press = (input, platform) => {
    let prevented = false;
    const sent = [];
    handleNumpadZoom({ preventDefault: () => { prevented = true; } }, { type: "keyDown", ...input }, (action) => sent.push(action), platform);
    assert.equal(prevented, sent.length > 0, "kept from the page only when it is the menu's");
    return sent;
  };
  assert.deepEqual(press({ code: "NumpadAdd", meta: true }, "darwin"), ["view:zoom-in"]);
  assert.deepEqual(press({ code: "NumpadSubtract", control: true }, "win32"), ["view:zoom-out"]);
  assert.deepEqual(press({ code: "Numpad0", meta: true }, "darwin"), ["view:actual-size"]);
  assert.deepEqual(press({ code: "NumpadAdd", control: true }, "darwin"), [], "Ctrl is not the modifier on macOS");
  assert.deepEqual(press({ code: "NumpadAdd" }, "win32"), [], "no modifier: the key types");
  assert.deepEqual(press({ code: "NumpadAdd", meta: true, shift: true }, "darwin"), []);
  assert.deepEqual(press({ code: "KeyA", control: true }, "win32"), []);
  assert.deepEqual(press({ type: "keyUp", code: "NumpadAdd", meta: true }, "darwin"), []);
});
