import { describe, expect, it } from "vitest";
import {
  SHORTCUT_ACTIONS,
  FIXED_SHORTCUTS,
  bindingKeys,
  bindingProblem,
  bindingsFor,
  defaultBindings,
  eventBinding,
  findConflicts,
  formatBinding,
  matchBinding,
  menuAccelerator,
  normalizeBinding,
  sanitizeOverrides,
  toAccelerator,
} from "../../shared/shortcuts.mjs";

const key = (code, mods = {}) => ({ code, key: "", ...mods });

describe("shortcut bindings", () => {
  it("every default and fixed key is already in normal form", () => {
    for (const platform of ["darwin", "win32"]) {
      for (const action of SHORTCUT_ACTIONS) {
        for (const binding of defaultBindings(action, platform)) {
          expect(normalizeBinding(binding), `${action.id} ${binding}`).toBe(binding);
          expect(bindingProblem(binding, action.id, platform), `${action.id} ${binding}`).toBeNull();
        }
      }
      for (const fixed of FIXED_SHORTCUTS) {
        for (const binding of fixed.keys) expect(normalizeBinding(binding)).toBe(binding);
      }
    }
  });

  it("no two defaults collide", () => {
    for (const platform of ["darwin", "win32"]) {
      for (const action of SHORTCUT_ACTIONS) {
        for (const binding of defaultBindings(action, platform)) {
          expect(findConflicts(binding, action.id, {}, platform), `${action.id} ${binding}`).toEqual([]);
        }
      }
    }
  });

  it("reads a keydown as modifiers plus the physical key", () => {
    expect(eventBinding(key("KeyP"), "darwin")).toBe("KeyP");
    expect(eventBinding(key("KeyP", { metaKey: true }), "darwin")).toBe("Mod+KeyP");
    expect(eventBinding(key("KeyP", { ctrlKey: true }), "win32")).toBe("Mod+KeyP");
    // ⌃ is its own modifier on a Mac; the Windows key is not one at all.
    expect(eventBinding(key("KeyF", { metaKey: true, ctrlKey: true }), "darwin")).toBe("Mod+Ctrl+KeyF");
    expect(eventBinding(key("KeyP", { metaKey: true }), "win32")).toBe("KeyP");
    // Shift changes the character, not the code.
    expect(eventBinding({ code: "Digit3", key: "#", shiftKey: true }, "darwin")).toBe("Shift+Digit3");
    // The number pad rates like the top row.
    expect(eventBinding(key("Numpad4"), "darwin")).toBe("Digit4");
    // A lone modifier and an input method mid-composition are not shortcuts.
    expect(eventBinding({ code: "ShiftLeft", key: "Shift", shiftKey: true }, "darwin")).toBeNull();
    expect(eventBinding({ code: "ShiftLeft", key: "Shift", shiftKey: true }, "darwin", { partial: true })).toBe("Shift+");
    expect(eventBinding({ code: "KeyP", key: "Process" }, "darwin")).toBeNull();
    expect(eventBinding({ code: "KeyP", key: "p", isComposing: true }, "darwin")).toBeNull();
    // No code (some synthetic events): fall back to the key.
    expect(eventBinding({ code: "", key: "x" }, "darwin")).toBe("KeyX");
    expect(eventBinding({ code: "", key: " " }, "darwin")).toBe("Space");
  });

  it("labels keys the platform's way", () => {
    expect(formatBinding("Mod+Shift+KeyP", "darwin")).toBe("⇧⌘P");
    expect(formatBinding("Mod+Shift+KeyP", "win32")).toBe("Ctrl+Shift+P");
    expect(formatBinding("Mod+Backspace", "darwin")).toBe("⌘⌫");
    expect(formatBinding("Mod+Enter", "win32")).toBe("Ctrl+Enter");
    expect(formatBinding("Digit0", "darwin")).toBe("0");
    expect(formatBinding("Space", "darwin", { Space: "空格" })).toBe("空格");
    expect(formatBinding("Mod+Shift+", "darwin")).toBe("⇧⌘");
    expect(formatBinding("Mod+Shift+", "win32")).toBe("Ctrl+Shift+");
  });

  it("takes a binding apart into its keys, in the order shown", () => {
    expect(bindingKeys("Mod+Shift+KeyP", "darwin")).toEqual([
      { key: "Shift", label: "⇧" }, { key: "Mod", label: "⌘" }, { key: "KeyP", label: "P" },
    ]);
    expect(bindingKeys("Mod+Shift+KeyP", "win32").map((entry) => entry.label)).toEqual(["Ctrl", "Shift", "P"]);
    expect(bindingKeys("Space", "darwin", { Space: "空格" })).toEqual([{ key: "Space", label: "空格" }]);
    expect(bindingKeys("Mod+", "darwin")).toEqual([{ key: "Mod", label: "⌘" }]);
    expect(bindingKeys("", "darwin")).toEqual([]);
  });

  it("turns bindings into Electron accelerators", () => {
    expect(toAccelerator("Mod+Comma")).toBe("CmdOrCtrl+,");
    expect(toAccelerator("Mod+Ctrl+KeyF")).toBe("CmdOrCtrl+Ctrl+F");
    expect(toAccelerator("F11")).toBe("F11");
    expect(toAccelerator("Mod+Shift+Digit1")).toBe("CmdOrCtrl+Shift+1");
    expect(menuAccelerator("app:open-settings", {}, "darwin")).toBe("CmdOrCtrl+,");
    expect(menuAccelerator("app:open-settings", { "app.settings": ["Mod+Shift+KeyS"] }, "darwin")).toBe("CmdOrCtrl+Shift+S");
    // Unbound: the menu item shows no keys.
    expect(menuAccelerator("app:open-settings", { "app.settings": [] }, "darwin")).toBeUndefined();
  });

  it("refuses system keys and bare letters for menu items", () => {
    expect(bindingProblem("Mod+KeyC", "flag.pick", "darwin")).toBe("reserved");
    expect(bindingProblem("Escape", "flag.pick", "darwin")).toBe("reserved");
    expect(bindingProblem("ArrowLeft", "rating.1", "darwin")).toBe("reserved");
    // Undo is the editor's, so the editor's own Save can't take it…
    expect(bindingProblem("Mod+KeyZ", "editor.save", "darwin")).toBe("reserved");
    expect(bindingProblem("KeyN", "catalog.new", "darwin")).toBe("needsModifier");
    expect(bindingProblem("KeyK", "app.settings", "darwin")).toBe("needsModifier");
    expect(bindingProblem("F5", "view.refresh", "darwin")).toBeNull();
    expect(bindingProblem("Mod+", "flag.pick", "darwin")).toBe("modifierOnly");
  });

  it("finds the action a key belongs to, Shift adding 'and go to the next'", () => {
    const scopes = ["global", "library", "gallery"];
    expect(matchBinding("KeyP", scopes, {}, "darwin")).toEqual({ id: "flag.pick", advance: false });
    expect(matchBinding("Shift+KeyP", scopes, {}, "darwin")).toEqual({ id: "flag.pick", advance: true });
    expect(matchBinding("Shift+Digit3", scopes, {}, "darwin")).toEqual({ id: "rating.3", advance: true });
    // Proof is the lightbox's alone.
    expect(matchBinding("Mod+KeyP", scopes, {}, "darwin")).toBeNull();
    expect(matchBinding("Mod+KeyP", ["global", "library", "lightbox"], {}, "darwin")).toEqual({ id: "lightbox.proof", advance: false });
    // Shift doesn't make a non-advancing action advance.
    expect(matchBinding("Shift+KeyE", scopes, {}, "darwin")).toBeNull();
    // A rebound action answers to its new key only.
    const overrides = { "flag.pick": ["KeyK"] };
    expect(matchBinding("KeyK", scopes, overrides, "darwin")).toEqual({ id: "flag.pick", advance: false });
    expect(matchBinding("KeyP", scopes, overrides, "darwin")).toBeNull();
  });

  it("finds conflicts across scopes that can be live together", () => {
    expect(findConflicts("KeyX", "flag.pick", {}, "darwin")).toEqual(["flag.reject"]);
    // Shift+X is "reject and go to the next".
    expect(findConflicts("Shift+KeyX", "photo.edit", {}, "darwin")).toEqual(["flag.reject"]);
    // The editor's keys and the grid's don't meet.
    expect(findConflicts("KeyP", "editor.save", {}, "darwin")).toEqual([]);
    // A global key meets everything.
    expect(findConflicts("KeyP", "app.shortcuts", {}, "darwin")).toEqual(["flag.pick"]);
  });

  it("exports with Lightroom Classic’s key across surfaces and leaves user bindings alone", () => {
    for (const platform of ["darwin", "win32"]) {
      const chord = eventBinding(key("KeyE", { shiftKey: true, [platform === "darwin" ? "metaKey" : "ctrlKey"]: true }), platform);
      expect(formatBinding(chord, platform)).toBe(platform === "darwin" ? "⇧⌘E" : "Ctrl+Shift+E");
      expect(matchBinding(chord, ["global"], {}, platform)?.id).toBe("app.export");
      expect(findConflicts(chord, "editor.save", {}, platform)).toEqual(["app.export"]);
      for (const id of ["photo.openExternal", "view.map", "lightbox.info", "editor.saveAs", "app.settings"]) {
        expect(bindingsFor("app.export", { [id]: [chord] }, platform)).toEqual([]);
      }
      expect(bindingsFor("app.export", { "flag.pick": ["Mod+KeyE"] }, platform)).toEqual([]);
      expect(matchBinding(chord, ["global"], { "app.export": [] }, platform)).toBeNull();
    }
  });

  it("Quick Jump uses the platform modifier and yields to a saved shortcut", () => {
    for (const platform of ["darwin", "win32"]) {
      const binding = eventBinding(key("KeyK", platform === "darwin" ? { metaKey: true } : { ctrlKey: true }), platform);
      expect(matchBinding(binding, ["gallery"], {}, platform)?.id).toBe("view.quickJump");
      expect(matchBinding(binding, ["lightbox", "library"], {}, platform)).toBeNull();
      const saved = { "flag.pick": [binding] };
      expect(bindingsFor("view.quickJump", saved, platform)).toEqual([]);
      expect(matchBinding(binding, ["gallery", "library"], saved, platform)?.id).toBe("flag.pick");
    }
  });

  it("external editing follows the library selection and yields to older bindings", () => {
    const expected = { id: "photo.openExternal", advance: false };
    expect(matchBinding("Mod+KeyE", ["library", "gallery"], {}, "darwin")).toEqual(expected);
    expect(matchBinding("Mod+KeyE", ["library", "lightbox"], {}, "win32")).toEqual(expected);
    expect(matchBinding("Mod+KeyE", ["editor"], {}, "darwin")).toBeNull();
    const overrides = { "view.map": ["Mod+KeyE"] };
    expect(bindingsFor("photo.openExternal", overrides, "darwin")).toEqual([]);
    expect(matchBinding("Mod+KeyE", ["gallery", "library"], overrides, "darwin")).toEqual({ id: "view.map", advance: false });
  });

  it("Move to Trash's default keys give way to keys the user gave another action", () => {
    const scopes = ["global", "library", "gallery"];
    expect(matchBinding("Shift+Backspace", scopes, {}, "darwin")).toEqual({ id: "photo.trash", advance: false });
    expect(matchBinding("Shift+Delete", ["global", "library", "lightbox"], {}, "win32")).toEqual({ id: "photo.trash", advance: false });
    // Plain ⌫ and ⌘⌫ stay what they were.
    expect(matchBinding("Backspace", scopes, {}, "darwin")).toEqual({ id: "photo.delete", advance: false });
    expect(matchBinding("Mod+Backspace", scopes, {}, "darwin")).toEqual({ id: "photo.deleteRejected", advance: false });

    // The very key, on an action listed after it.
    const same = { "view.map": ["Shift+Backspace"] };
    expect(bindingsFor("photo.trash", same, "darwin")).toEqual(["Shift+Delete"]);
    expect(matchBinding("Shift+Backspace", scopes, same, "darwin")).toEqual({ id: "view.map", advance: false });
    // Reject on ⌫: ⇧⌫ is "reject and go to the next".
    const advance = { "flag.reject": ["Backspace"], "photo.delete": ["Delete"] };
    expect(bindingsFor("photo.trash", advance, "darwin")).toEqual(["Shift+Delete"]);
    expect(matchBinding("Shift+Backspace", scopes, advance, "darwin")).toEqual({ id: "flag.reject", advance: true });
    // The editor's keys don't meet it, and keys the user gave it are its own.
    expect(bindingsFor("photo.trash", { "editor.save": ["Shift+Delete"] }, "darwin")).toEqual(["Shift+Backspace", "Shift+Delete"]);
    expect(bindingsFor("photo.trash", { ...same, "photo.trash": ["Shift+Backspace"] }, "darwin")).toEqual(["Shift+Backspace"]);
  });

  it("Save As has Save's key with Shift, unless the user gave that to another action", () => {
    const both = (overrides) => [bindingsFor("editor.save", overrides, "darwin"), bindingsFor("editor.saveAs", overrides, "darwin")];
    expect(both({})).toEqual([["Mod+KeyS"], ["Mod+Shift+KeyS"]]);
    expect(matchBinding("Mod+KeyS", ["editor"], {}, "darwin")).toEqual({ id: "editor.save", advance: false });
    expect(matchBinding("Mod+Shift+KeyS", ["editor"], {}, "win32")).toEqual({ id: "editor.saveAs", advance: false });
    // Only in the editor.
    expect(matchBinding("Mod+Shift+KeyS", ["global", "library", "gallery"], {}, "darwin")).toBeNull();

    // A key the user gave Save before there was a Save As stays Save's.
    expect(both({ "editor.save": ["Mod+Enter"] })).toEqual([["Mod+Enter"], ["Mod+Shift+KeyS"]]);
    const shifted = { "editor.save": ["Mod+Shift+KeyS"] };
    expect(both(shifted)).toEqual([["Mod+Shift+KeyS"], []]);
    expect(matchBinding("Mod+Shift+KeyS", ["editor"], shifted, "darwin")).toEqual({ id: "editor.save", advance: false });
    expect(both({ "app.settings": ["Mod+Shift+KeyS"] })[1]).toEqual([]);
    // The grid's keys don't meet the editor's.
    expect(both({ "photo.addTags": ["Mod+Shift+KeyS"] })[1]).toEqual(["Mod+Shift+KeyS"]);
  });

  it("the layers panel's six are the editor's, on ⌘] ⌘[ ⇧⌘H ⇧⌘L ⌘G ⇧⌘G, and give way to keys of the whole app the user set", () => {
    const keys = {
      "editor.bringForward": ["Mod+BracketRight", "⌘]", "Ctrl+]"],
      "editor.sendBackward": ["Mod+BracketLeft", "⌘[", "Ctrl+["],
      "editor.toggleVisible": ["Mod+Shift+KeyH", "⇧⌘H", "Ctrl+Shift+H"],
      "editor.toggleLock": ["Mod+Shift+KeyL", "⇧⌘L", "Ctrl+Shift+L"],
      "editor.group": ["Mod+KeyG", "⌘G", "Ctrl+G"],
      "editor.ungroup": ["Mod+Shift+KeyG", "⇧⌘G", "Ctrl+Shift+G"],
    };
    for (const [id, [binding, mac, windows]] of Object.entries(keys)) {
      expect(SHORTCUT_ACTIONS.find((action) => action.id === id)).toMatchObject({ group: "editor", scope: "editor", yields: true });
      expect(bindingsFor(id, {}, "darwin")).toEqual([binding]);
      expect([formatBinding(binding, "darwin"), formatBinding(binding, "win32")]).toEqual([mac, windows]);
      for (const platform of ["darwin", "win32"]) expect(matchBinding(binding, ["editor"], {}, platform)).toEqual({ id, advance: false });
      // Not in the library: the editor's keys and the grid's don't meet.
      expect(matchBinding(binding, ["global", "library", "gallery"], {}, "darwin")).toBeNull();
      expect(SHORTCUT_ACTIONS.find((action) => action.id === id).menu).toBeUndefined();
    }
    // A key of the whole app the user set before is still that action's.
    const before = { "app.settings": ["Mod+Shift+KeyH"] };
    expect(bindingsFor("editor.toggleVisible", before, "darwin")).toEqual([]);
    expect(matchBinding("Mod+Shift+KeyH", ["global", "editor"], before, "darwin")).toEqual({ id: "app.settings", advance: false });
    // ⌘H is the system's: Hide can't be on it.
    expect(bindingProblem("Mod+KeyH", "editor.toggleVisible", "darwin")).toBe("reserved");
    // Rebound, the new key does it and the old one doesn't.
    const rebound = { "editor.bringForward": ["Mod+Alt+ArrowUp"] };
    expect(matchBinding("Mod+Alt+ArrowUp", ["editor"], rebound, "darwin")).toEqual({ id: "editor.bringForward", advance: false });
    expect(matchBinding("Mod+BracketRight", ["editor"], rebound, "darwin")).toBeNull();
  });

  it("the arrows, with Shift too, are the editor's nudge: no action of the editor or the whole app can have them, and one stored is let go", () => {
    const nudge = FIXED_SHORTCUTS.find((entry) => entry.id === "fixed.nudge");
    expect(nudge).toMatchObject({ group: "editor", scope: "editor" });
    const arrows = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"];
    expect(nudge.keys).toEqual([...arrows, ...arrows.map((code) => `Shift+${code}`)]);
    expect(nudge.shown, "the name says what Shift does").toEqual(arrows);
    for (const platform of ["darwin", "win32"]) {
      for (const binding of nudge.keys) {
        expect(bindingProblem(binding, "editor.bringForward", platform), binding).toBe("reserved");
        expect(bindingProblem(binding, "app.shortcuts", platform), binding).toBe("reserved");
      }
      // The grid's arrows are its own, beside the editor's.
      expect(bindingProblem("Shift+ArrowLeft", "photo.addTags", platform)).toBeNull();
      // With ⌘ or ⌥ they are free.
      expect(bindingProblem("Mod+Alt+ArrowUp", "editor.bringForward", platform)).toBeNull();
    }
    // Given before there was a nudge: dropped on the way in, and the action is on no key,
    // not back on its default. Given to the grid, it stays.
    const stored = { "editor.save": ["Shift+ArrowDown"], "app.settings": ["Shift+ArrowUp", "Mod+Comma"], "photo.addTags": ["Shift+ArrowLeft"] };
    expect(sanitizeOverrides(stored, "darwin")).toEqual({ "editor.save": [], "app.settings": ["Mod+Comma"], "photo.addTags": ["Shift+ArrowLeft"] });
  });

  it("⌘= ⌘- ⌘0 zoom the picture in front, and stay the interface scale's for who set them so", () => {
    const keys = { "photo.zoomIn": ["Mod+Equal", "view:zoom-in", "="], "photo.zoomOut": ["Mod+Minus", "view:zoom-out", "-"], "photo.actualSize": ["Mod+Digit0", "view:actual-size", "0"] };
    for (const platform of ["darwin", "win32"]) {
      for (const [id, [binding, menu, key]] of Object.entries(keys)) {
        expect(matchBinding(binding, ["global"], {}, platform)).toEqual({ id, advance: false });
        expect(menuAccelerator(menu, {}, platform)).toBe(`CmdOrCtrl+${key}`);
      }
      // The interface scale's have none until the user gives them some.
      for (const menu of ["view:ui-larger", "view:ui-smaller", "view:ui-reset"]) expect(menuAccelerator(menu, {}, platform)).toBeUndefined();
    }
    const kept = { "view.zoomIn": ["Mod+Equal", "Mod+Shift+Equal"] };
    expect(menuAccelerator("view:ui-larger", kept, "darwin")).toBe("CmdOrCtrl+=");
    expect(bindingsFor("photo.zoomIn", kept, "darwin")).toEqual([]);
  });

  it("keeps only valid overrides, and an empty list means no keys", () => {
    const clean = sanitizeOverrides({
      "flag.pick": ["Shift+Mod+KeyK", "Mod+KeyK", "Mod+KeyC", "nonsense"],
      "rating.1": [],
      "made.up": ["KeyQ"],
      "catalog.new": ["KeyN"],
    }, "darwin");
    expect(clean).toEqual({ "flag.pick": ["Mod+Shift+KeyK", "Mod+KeyK"], "rating.1": [], "catalog.new": [] });
    expect(bindingsFor("rating.1", clean, "darwin")).toEqual([]);
    expect(bindingsFor("rating.2", clean, "darwin")).toEqual(["Digit2"]);
    expect(sanitizeOverrides(null, "darwin")).toEqual({});
    expect(sanitizeOverrides(["KeyP"], "darwin")).toEqual({});
  });
});
