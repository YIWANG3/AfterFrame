// Parks the Mac's real cursor where no test window can be, before the Mac
// E2E: in the middle of the menu bar's top row. Run with
//
//   osascript -l JavaScript .github/scripts/park-cursor.js [--dry-run]
//
// JavaScript for Automation, not Node: AppKit and CoreGraphics through the
// ObjC bridge, nothing to install. --dry-run says where it would go and moves
// nothing.
//
// Why: Playwright's pointer is the page's alone, and the real cursor stays
// wherever it was. Every app the suite launches shows its window at once,
// sized to the main display's work area, so on the Mac mini the three
// workers' windows lie on top of each other with the real cursor inside all
// of them. Each time a worker's app opens or closes a window, macOS tells the
// windows under the cursor it left or came back, at the cursor's real
// position, and Chromium hands the page a pointerleave or a pointermove
// there. The lightbox's bars hide on that (e2e/22, 86 and 195 failed so on
// the mini, 2026-12-17/18) while Playwright's pointer rests on a control it
// then can't click. With the cursor on the menu bar no window is under it,
// so nothing is sent.
//
// The menu bar is outside every window's work area as long as it doesn't
// hide itself: a menu bar set to hide moves the work area to the screen's
// top, and then this fails instead of parking the cursor in a window. A spec
// that takes its window to (simple) full screen covers the menu bar too, but
// only with its own window, and only while it is there.
ObjC.import("AppKit");
ObjC.import("CoreGraphics");

function run(argv) {
  const dryRun = argv.includes("--dry-run");
  const screens = $.NSScreen.screens;
  if (!screens.count) throw new Error("park-cursor: no screen to park the cursor on");

  // AppKit counts up from the primary display's bottom-left corner,
  // CoreGraphics down from its top-left. The primary display has the menu bar.
  const primary = screens.objectAtIndex(0).frame;
  const target = { x: Math.round(primary.origin.x + primary.size.width / 2), y: 1 };
  const inAppKit = { x: target.x, y: primary.size.height - target.y };

  const visible = [];
  for (let i = 0; i < screens.count; i += 1) visible.push(screens.objectAtIndex(i).visibleFrame);
  const inside = (r, p) => p.x >= r.origin.x && p.x < r.origin.x + r.size.width
    && p.y >= r.origin.y && p.y < r.origin.y + r.size.height;
  if (visible.some((r) => inside(r, inAppKit))) {
    throw new Error("park-cursor: the menu bar's top row is inside a screen's work area (is the menu bar set to hide itself?)");
  }

  const where = () => {
    const p = $.NSEvent.mouseLocation;
    return { x: Math.round(p.x), y: Math.round(primary.size.height - p.y) };
  };
  const before = where();
  if (dryRun) return `park-cursor: would move the cursor from ${before.x},${before.y} to ${target.x},${target.y} (dry run)`;

  const error = $.CGWarpMouseCursorPosition(target);
  if (error !== 0) throw new Error(`park-cursor: CGWarpMouseCursorPosition failed (${error})`);
  delay(0.1);
  const after = where();
  if (Math.abs(after.x - target.x) > 1 || Math.abs(after.y - target.y) > 1) {
    throw new Error(`park-cursor: the cursor is at ${after.x},${after.y}, not ${target.x},${target.y}`);
  }
  return `park-cursor: cursor moved from ${before.x},${before.y} to ${after.x},${after.y}, on the menu bar`;
}
