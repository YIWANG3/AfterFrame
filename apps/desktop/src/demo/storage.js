// The demo remembers nothing: localStorage and sessionStorage in memory, for
// this page alone. Several demos play on the home page at once, and the real
// web build (try/web.html) is on the same origin; none of them should find
// another's thumbnail size, open filter bar or last-used style.
//
// It starts with the app's panes at their narrowest, as the window is small.
// Imported first: the app reads its settings as it loads.

const PREFS = {
  "gallery.thumbSize": 120,
  sidebarWidth: 200,
  inspectorWidth: 240,
};

const memory = new Map(Object.entries(PREFS).map(([key, value]) => [`afterframe.pref.${key}`, JSON.stringify(value)]));
Object.assign(Storage.prototype, {
  getItem: (key) => memory.get(String(key)) ?? null,
  setItem: (key, value) => { memory.set(String(key), String(value)); },
  removeItem: (key) => { memory.delete(String(key)); },
  clear: () => memory.clear(),
});
