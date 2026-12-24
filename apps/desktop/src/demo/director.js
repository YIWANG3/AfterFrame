// Plays a scripted tour of the real app: a drawn cursor glides to each
// control and the director fires the same pointer, mouse and key events a
// person would, so everything that happens is the app's own code. A caption
// names the chapter. The visitor takes over by clicking, pressing a key or
// scrolling inside the demo, or when the page around it says so
// (postMessage "afterframe-demo:takeover"); the tour stops where it is and
// the app is theirs. The page can also hold it ("afterframe-demo:pause") and
// let it go on ("afterframe-demo:resume"), and hears how far along it is.

import i18n from "../i18n";
import { stayPut } from "./stayPut";
import { cameraNames, seedSampleTags } from "./seed";
import { REPAINT_STEM, addRepaintPhoto, fakeRepaint } from "./fakeAi";
import { addPeoplePhotos, fakePeople, findPeople } from "./fakePeople";
import { fakeDepth } from "./fakeDepth";
import { fakeHandwriting, handwritingDemo } from "./fakeHandwriting";
import { collectFog, line, openTerminal, showInApp, typeLine } from "./fakeAgent";

const STOP = Symbol("demo stopped");
const zh = () => i18n.language?.startsWith("zh");
const t = (cn, en) => (zh() ? cn : en);

let stopped = false;
let cursor;
let caption;
let replay;
let curtain;

// ── waiting ──

// Getting a tour to its starting point happens out of sight, so it doesn't
// wait for anyone to follow it.
let unseen = false;

// Every wait of the tour, so that a pause holds it wherever it is, and taking
// over ends it there.
const waits = new Set();
let paused = false;
let pausedAt = 0;
let pausedFor = 0;

// How much of the tour has been played, in the time its own waits take
// (LENGTHS): the same on a slow machine, which only waits for the app longer.
let played = 0;

function sleep(ms, { counts = true } = {}) {
  return new Promise((resolve, reject) => {
    if (stopped) { reject(STOP); return; }
    const total = unseen ? Math.min(ms, 16) : ms;
    const wait = { reject, left: total, counts: counts && !unseen };
    wait.run = () => {
      wait.since = performance.now();
      wait.timer = setTimeout(() => {
        waits.delete(wait);
        if (wait.counts) played += total;
        resolve();
      }, wait.left);
    };
    wait.hold = () => {
      clearTimeout(wait.timer);
      wait.left = Math.max(0, wait.left - (performance.now() - wait.since));
    };
    wait.done = () => Math.min(total, total - wait.left + (paused ? 0 : performance.now() - wait.since));
    waits.add(wait);
    if (!paused) wait.run();
  });
}

function pause() {
  if (paused || stopped) return;
  for (const wait of waits) wait.hold();
  paused = true;
  pausedAt = Date.now();
}

function resume() {
  if (!paused || stopped) return;
  paused = false;
  pausedFor += Date.now() - pausedAt;
  for (const wait of waits) wait.run();
}

async function waitFor(find, timeout = 10000) {
  const from = Date.now() - pausedFor;
  for (;;) {
    const found = find();
    if (found) return found;
    if (Date.now() - pausedFor - from > timeout) throw new Error("demo: a step's target never appeared");
    await sleep(100, { counts: false });
  }
}

const byText = (selector, ...texts) => () =>
  [...document.querySelectorAll(selector)].find((el) => texts.includes(el.textContent.trim()) && visible(el));
const card = (stem) => () => {
  const img = document.querySelector(`img[alt="${stem}"]`);
  return img?.getBoundingClientRect().width ? img : null;
};
function visible(el) {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight;
}

// ── the cursor ──

function overlay() {
  const style = document.createElement("style");
  style.textContent = `
    .af-demo-cursor { position: fixed; left: 0; top: 0; z-index: 2147483647; pointer-events: none;
      width: 22px; height: 22px; transition: transform .55s cubic-bezier(.4,.0,.2,1), opacity .3s; }
    .af-demo-cursor.press { scale: .86; }
    .af-demo-caption { position: fixed; left: 50%; bottom: 18px; translate: -50% 0; z-index: 2147483647;
      pointer-events: none; padding: 8px 14px; border-radius: 999px; font: 500 13px/1.4 -apple-system, "PingFang SC", system-ui, sans-serif;
      color: #fff; background: rgba(20,20,22,.78); backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px);
      box-shadow: 0 6px 24px rgba(0,0,0,.25); transition: opacity .3s; white-space: nowrap; }
    .af-demo-caption:empty { opacity: 0; }
    .af-demo-curtain { position: fixed; inset: 0; z-index: 2147483646; pointer-events: none; background: #000; border-radius: 26px; transition: opacity .25s; }
    [data-theme="light"] .af-demo-curtain { background: #f2f2f3; }
    /* What a demo doesn't need: the app's invitation to get the app. */
    [data-testid="desktop-hint"] { display: none !important; }
    /* The Mac window's buttons, where the app has macOS put them
       (electron/windowChrome.js); the room for them is the app's own. */
    .af-demo-lights { position: fixed; left: 18px; top: 16px; z-index: 2147483645; display: flex; gap: 8px; pointer-events: none; }
    .af-demo-lights i { width: 14px; height: 14px; border-radius: 50%; box-shadow: inset 0 0 0 .5px rgb(0 0 0 / 18%); }
    .af-demo-replay { position: fixed; right: 16px; bottom: 16px; z-index: 2147483647; padding: 8px 14px; border: 0;
      border-radius: 999px; font: 500 13px/1.4 -apple-system, "PingFang SC", system-ui, sans-serif; color: #fff;
      background: rgba(20,20,22,.78); backdrop-filter: blur(12px); cursor: pointer; }
  `;
  document.head.append(style);
  cursor = document.createElement("div");
  cursor.className = "af-demo-cursor";
  cursor.innerHTML = `<svg viewBox="0 0 24 24" width="22" height="22"><path d="M4 2.5v17.2l4.6-4.4 3 6.8 3-1.3-3-6.7h6.3z" fill="#111" stroke="#fff" stroke-width="1.4" stroke-linejoin="round"/></svg>`;
  cursor.style.transform = `translate(${innerWidth * 0.6}px, ${innerHeight * 0.7}px)`;
  caption = document.createElement("div");
  caption.className = "af-demo-caption";
  curtain = document.createElement("div");
  curtain.className = "af-demo-curtain";
  if (embedded) caption.style.display = "none";
  // In the page, the page fades the demo in.
  if (embedded) curtain.style.transition = "none";
  // The desktop app's shell: its window corner and the room for the buttons.
  document.documentElement.classList.add("electron", "platform-darwin");
  const lights = document.createElement("div");
  lights.className = "af-demo-lights";
  lights.innerHTML = ["#ff5f57", "#febc2e", "#28c840"].map((color) => `<i style="background:${color}"></i>`).join("");
  document.body.append(cursor, caption, lights, curtain);
}

let at = { x: 0, y: 0 };
let hovered = null;
// Glide there, then tell what's under it that the pointer arrived: hover-only
// controls (the lightbox's, a submenu) open on these as they do for a mouse.
async function moveTo(el) {
  const r = el.getBoundingClientRect();
  at = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  cursor.style.transform = `translate(${at.x - 4}px, ${at.y - 3}px)`;
  await sleep(650);
  const under = document.elementFromPoint(at.x, at.y);
  if (under && under !== hovered) {
    if (hovered) {
      fire(hovered, PointerEvent, "pointerout", { relatedTarget: under });
      fire(hovered, MouseEvent, "mouseout", { relatedTarget: under });
    }
    fire(under, PointerEvent, "pointerover", { relatedTarget: hovered });
    fire(under, MouseEvent, "mouseover", { relatedTarget: hovered });
    hovered = under;
  }
  if (under) {
    fire(under, PointerEvent, "pointermove");
    fire(under, MouseEvent, "mousemove");
  }
}

async function hover(find) {
  await moveTo(await waitFor(find));
  await sleep(400);
}

function fire(el, Type, type, init = {}) {
  el.dispatchEvent(new Type(type, {
    bubbles: true, cancelable: true, composed: true, view: window,
    clientX: at.x, clientY: at.y, screenX: at.x, screenY: at.y,
    pointerId: 1, pointerType: "mouse", isPrimary: true, ...init,
  }));
}

async function click(find, { meta = false, ctrl = false, button = 0, double = false } = {}) {
  const el = await waitFor(find);
  el.scrollIntoView({ block: "nearest", inline: "nearest" });
  await moveTo(el);
  // What's under the pointer, unless something else covers the target there
  // (a toast over the bottom of a panel): then the target itself.
  const under = document.elementFromPoint(at.x, at.y);
  const target = under && el.contains(under) ? under : el;
  const mods = { metaKey: meta, ctrlKey: ctrl, button, buttons: button === 2 ? 2 : 1 };
  const once = (detail) => {
    fire(target, PointerEvent, "pointerdown", mods);
    fire(target, MouseEvent, "mousedown", { ...mods, detail });
    fire(target, PointerEvent, "pointerup", { ...mods, buttons: 0 });
    fire(target, MouseEvent, "mouseup", { ...mods, buttons: 0, detail });
    if (button === 2) fire(target, MouseEvent, "contextmenu", { ...mods, detail });
    else fire(target, MouseEvent, "click", { ...mods, buttons: 0, detail });
  };
  cursor.classList.add("press");
  // A real press moves the focus away from wherever it was (a search field
  // keeps ⌘A otherwise). Only a field takes it: focusing a card or a button
  // from script would draw the keyboard focus ring a mouse press never shows.
  const field = target.closest("input, textarea, select, [contenteditable=true]");
  if (field) field.focus({ preventScroll: true });
  else document.activeElement?.blur?.();
  once(1);
  if (double) { once(2); fire(target, MouseEvent, "dblclick", { ...mods, buttons: 0, detail: 2 }); }
  await sleep(140);
  cursor.classList.remove("press");
  await sleep(450);
}

// Press on the target's middle and pull it by (dx, dy).
async function drag(find, dx, dy) {
  await moveTo(await waitFor(find));
  const from = { ...at };
  const target = document.elementFromPoint(at.x, at.y);
  const held = { button: 0, buttons: 1 };
  fire(target, PointerEvent, "pointerdown", held);
  fire(target, MouseEvent, "mousedown", held);
  const steps = 30;
  cursor.style.transition = "none";
  try {
    for (let i = 1; i <= steps; i += 1) {
      at.x = from.x + (dx * i) / steps;
      at.y = from.y + (dy * i) / steps;
      cursor.style.transform = `translate(${at.x}px, ${at.y}px)`;
      fire(target, PointerEvent, "pointermove", held);
      fire(target, MouseEvent, "mousemove", held);
      await sleep(22);
    }
  } finally {
    // Let go also when the visitor takes over halfway.
    cursor.style.transition = "";
    fire(target, PointerEvent, "pointerup", { button: 0, buttons: 0 });
    fire(target, MouseEvent, "mouseup", { button: 0, buttons: 0 });
  }
  await sleep(300);
}

// Pull a range control to a value, the pointer along with it.
async function slide(find, to) {
  const input = await waitFor(find);
  await moveTo(input);
  const r = input.getBoundingClientRect();
  const [min, max, from] = [Number(input.min), Number(input.max), Number(input.value)];
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
  const steps = 40;
  cursor.style.transition = "none";
  for (let i = 0; i <= steps; i += 1) {
    const value = Math.round(from + ((to - from) * i) / steps);
    at.x = r.left + ((value - min) / (max - min)) * r.width;
    cursor.style.transform = `translate(${at.x - 4}px, ${at.y - 3}px)`;
    if (Number(input.value) !== value) {
      setValue.call(input, String(value));
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
    await sleep(22);
  }
  cursor.style.transition = "";
  await sleep(300);
}

// ⌘ on a Mac, Ctrl elsewhere: what the app's "Mod" means.
const MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

async function key(k, { mod = false } = {}) {
  const target = document.activeElement && document.activeElement !== document.body ? document.activeElement : document.body;
  const init = {
    key: k, code: k.length === 1 ? (/\d/.test(k) ? `Digit${k}` : `Key${k.toUpperCase()}`) : k,
    metaKey: mod && MAC, ctrlKey: mod && !MAC, bubbles: true, cancelable: true, composed: true,
  };
  target.dispatchEvent(new KeyboardEvent("keydown", init));
  target.dispatchEvent(new KeyboardEvent("keyup", init));
  await sleep(500);
}

// Type into the field `find` returns, after clicking it; with no `find`, into
// the field that has the focus (one that opened focused).
async function type(find, text) {
  const input = find ? await waitFor(find) : document.activeElement;
  if (find) await click(() => input);
  input.focus();
  const setValue = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value").set;
  for (const ch of [...text]) {
    setValue.call(input, input.value + ch);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await sleep(text.length > 20 ? 40 : 180);
  }
  await sleep(500);
}

async function clear(find) {
  const input = await waitFor(find);
  const setValue = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value").set;
  setValue.call(input, "");
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.blur();
  await sleep(600);
}

// ── the tour ──

const searchBox = () => [...document.querySelectorAll("input")].find((el) => el.placeholder === i18n.t("nav:toolbar.search") && visible(el));
const filterToggle = () => document.querySelector(`button[title="${i18n.t("nav:toolbar.filters")}"]`);
const filterStar = (n) => () => document.querySelectorAll("[data-facet-rating] button.p-0\\.5")[n - 1];
const infoToggle = () => document.querySelector('[data-testid="lightbox-info-toggle"]');
const newCollection = () => document.querySelector(`button[aria-label="${i18n.t("nav:sidebar.newFolder")}"]`);
const sidebarCollection = (name) => () =>
  [...document.querySelectorAll(".sidebar-folder-row")].find((el) => el.textContent.trim().startsWith(name) && visible(el));
const menuItem = (label) => byText("button, [role=menuitem], div", label);
// A collection in the context menu's "Add to collection" submenu: the target
// collection's row (a new one becomes the target) or one of the others.
const submenuRow = (name) => () =>
  [...document.querySelectorAll("button[data-target-folder], .popover-scroll button")].find((el) => el.textContent.trim().startsWith(name) && visible(el));

const sidebarItem = (label) => () =>
  [...document.querySelectorAll("aside button")].find((el) => el.textContent.trim().startsWith(label) && visible(el));
const tagButton = (name) => () =>
  [...document.querySelectorAll("button[title]")].find((el) => el.textContent.trim() === name && visible(el));
const addTagButton = () =>
  [...document.querySelectorAll("button")].find((el) => el.textContent.trim() === i18n.t("annotation:add") && visible(el));

const byTestId = (id) => () => {
  const el = document.querySelector(`[data-testid="${id}"]`);
  return el && visible(el) ? el : null;
};
// A button of the editor's insert bar, once it can be pressed: the photo is there to edit.
const insertButton = (what) => () => document.querySelector(`[data-testid="insert-${what}"]:not([aria-disabled])`);
const textPreset = (name) => () => document.querySelector(`[data-text-preset="${name}"]`);
// The nth of the frame templates: on their page, or in the artboard's panel once one is on.
const frameTemplate = (n) => () => [...document.querySelectorAll("[data-frame-template] > button")].filter(visible)[n];

// A style card in the repaint panel, by the start of its name.
const styleCard = (name) => () => {
  const label = [...document.querySelectorAll("button, [role=button]")].find((el) => el.textContent.trim().startsWith(name) && el.getBoundingClientRect().width);
  return label || null;
};

async function inRepaint() {
  await inLibrary();
  await addRepaintPhoto();
  await inEditor(REPAINT_STEM);
  await click(byTestId("crop-done"));
  await click(byTestId("image-repaint"));
  await waitFor(styleCard("Baroque"));
}

const repaintGenerate = {
  title: t("挑一种风格，生成", "Pick a style, generate"),
  async run() {
    await click(styleCard("Baroque"));
    await sleep(800);
    await click(byText("button", i18n.t("repaint:generate")));
    await sleep(2500);
  },
};

const repaintCompare = {
  title: t("和原图并排对比", "Side by side with the original"),
  async run() {
    await click(() => [...document.querySelectorAll("button[title]")].find((el) => el.title === i18n.t("repaint:compareSide")), { });
    await sleep(4000);
  },
};

const personTile = (id) => () => document.querySelector(`[data-person-group="${id}"] button`);
const personName = (id) => () => document.querySelector(`[data-person-group="${id}"] > button:nth-of-type(2)`);

const nameField = () => document.querySelector(`input[placeholder="${i18n.t("nav:people.namePlaceholder")}"]`);

// The wall with the people already found.
async function inPeople() {
  await inLibrary();
  await addPeoplePhotos();
  findPeople();
  await click(sidebarItem(i18n.t("nav:sidebar.people")));
  await waitFor(personTile("breeze"));
}

const peopleName = {
  title: t("给他们起名字", "Name them"),
  async run() {
    for (const [id, name] of [["breeze", t("林夏", "Lin Xia")], ["suit", t("周叙", "Zhou Xu")]]) {
      await click(personName(id));
      await click(nameField);
      await type(nameField, name);
      await key("Enter");
      await sleep(900);
    }
  },
};

const peopleOpen = {
  title: t("一个人的照片，一次找齐", "All of one person's photos"),
  async run() {
    await click(personTile("breeze"));
    await sleep(2000);
    await click(personTile("breeze"), { double: true });
    await sleep(3000);
  },
};

async function inHandwriting() {
  await inLibrary();
  await inEditor(handwritingDemo().photo);
  await click(insertButton("sticker"));
  await click(byTestId("sticker-handwriting"));
  await waitFor(byTestId("handwriting-text-input"));
}

const writingGenerate = {
  title: t("写什么、什么风格", "The words and the style"),
  async run() {
    const demo = handwritingDemo();
    await type(byTestId("handwriting-text-input"), demo.words);
    await click(byText("button", i18n.t(`editor:handwriting.styles.${demo.style}`)));
    await sleep(700);
    await click(byTestId("handwriting-generate"));
    await waitFor(byTestId("handwriting-candidate-0"));
    await sleep(1600);
  },
};

const writingAdd = {
  title: t("抠成贴纸，放到照片上", "A cut-out sticker on the photo"),
  async run() {
    await click(byTestId("handwriting-add"));
    await sleep(1000);
    // It lands in the middle: up into the sky, clear of what's in the photo.
    const sticker = () => document.querySelector("[data-selection-handle]")?.parentElement;
    await drag(sticker, 0, -(await waitFor(sticker)).getBoundingClientRect().height);
    await sleep(2600);
  },
};

async function inTerminal() {
  await inLibrary();
  openTerminal();
}

const agentAsk = {
  title: t("在终端里问 Agent", "Ask an agent in the terminal"),
  async run() {
    await sleep(600);
    await typeLine(t("把起雾的照片挑出来，放进一个新合集，然后在 AfterFrame 里给我看", "Pick out the foggy photos, put them in a new collection, and show me in AfterFrame"), sleep);
    await sleep(900);
  },
};

const agentWork = {
  title: t("Agent 直接操作图库", "The agent works in the library"),
  async run() {
    const fog = FOG();
    const name = t("起雾的照片", "Foggy photos");
    line("tool", `<b>afterframe · search_assets</b>(query: "${fog}")`);
    await sleep(900);
    const ids = await collectFog({ query: fog, name });
    line("out", t(`找到 ${ids.length} 张`, `${ids.length} photos`));
    await sleep(900);
    line("tool", `<b>afterframe · manage_collections</b>(create: "${name}", add: ${ids.length})`);
    await sleep(700);
    line("out", t(`已创建，加入 ${ids.length} 张`, `Created, ${ids.length} added`));
    await sleep(900);
    line("tool", `<b>afterframe · show_in_app</b>(${ids.length} assets)`);
    await sleep(500);
    showInApp(ids);
    line("out", t(`已在 AfterFrame 中选中 ${ids.length} 张`, `${ids.length} selected in AfterFrame`));
    await sleep(1200);
    line("say", t(`好了：${ids.length} 张起雾的照片放进了「${name}」，已经在 AfterFrame 里选中。`, `Done: ${ids.length} foggy photos are in "${name}" and selected in AfterFrame.`));
    await sleep(3500);
  },
};

async function inFindByList() {
  await inLibrary();
  cameraNames();
  await waitFor(card("IMG_1701"));
  await click(byTestId("find-list-open"));
  await waitFor(byTestId("find-list-input"));
}

const findByList = {
  title: t("贴入客户的编号清单", "Paste the client's list"),
  async run() {
    await type(byTestId("find-list-input"), t("要这几张：1702、1707，1712 还有 1713", "These please: 1702, 1707, 1712 and 1713"));
    await sleep(1800);
  },
};

const listToCollection = {
  title: t("一键放进合集", "Into a collection at once"),
  async run() {
    await type(byTestId("find-list-folder-name"), t("客户精选", "Client picks"));
    await click(byTestId("find-list-apply"));
    await click(sidebarCollection(t("客户精选", "Client picks")));
    await sleep(2500);
  },
};

async function inCollage() {
  await inLibrary();
  await click(card("sample-05"));
  for (const stem of ["sample-07", "sample-10", "sample-12"]) await click(card(stem), { meta: MAC, ctrl: !MAC });
  await click(card("sample-12"), { button: 2 });
  await click(menuItem(i18n.t("nav:gallery.menu.collage")));
  await waitFor(byTestId("collage-shuffle"));
  await waitFor(byTestId("collage-canvas"));
}

const collageLayout = (n) => () => document.querySelectorAll(".grid.grid-cols-5 > button")[n];

const changeLayout = {
  title: t("换个布局", "Change the layout"),
  async run() {
    for (const n of [4, 6, 8]) {
      await click(collageLayout(n));
      await sleep(1300);
    }
  },
};

const shuffleCollage = {
  title: t("换个顺序", "Shuffle them"),
  async run() {
    for (let i = 0; i < 2; i++) {
      await click(byTestId("collage-shuffle"));
      await sleep(1500);
    }
  },
};

const changeRatio = {
  title: t("换个比例", "Another ratio"),
  async run() {
    for (const ratio of ["9:16", "3:4"]) {
      await click(byText("button", ratio));
      await sleep(1600);
    }
  },
};

// The editor, on one of the library's photos: it opens in Crop.
async function inEditor(stem) {
  await click(card(stem));
  await key("e");
  await waitFor(insertButton("text"));
}

// A text put on the photo and selected, its looks in its panel, not yet the title.
async function inText() {
  await inLibrary();
  await inEditor("sample-05");
  await click(insertButton("text"));
  // Its words can be typed at once, once they have the focus: left as they are. By the event
  // itself, which the browser doesn't send while its window is not the one in front.
  fire(await waitFor(() => document.activeElement?.closest("[data-text-editor]")), FocusEvent, "focusout");
  await waitFor(textPreset("Dune"));
}

const layerText = () => [...document.querySelectorAll("textarea")].find(visible);

const addText = {
  title: t("加一行标题", "Add a title"),
  async run() {
    await click(textPreset("Dune"));
    await sleep(600);
    await clear(layerText);
    await type(layerText, "PACIFIC");
    await sleep(600);
    // Over the rock's shoulders, half of it against the sky: by the photo's height, which the
    // panels beside it have a say in.
    const title = () => document.querySelector("[data-selection-handle]")?.parentElement;
    await drag(title, 0, -0.28 * document.querySelector("[data-editor-photo-pan-hotspot]").getBoundingClientRect().height);
    await sleep(700);
  },
};

// A slider in the panel, by its label.
const sliderOf = (label) => () => {
  const text = [...document.querySelectorAll("span, div, label")].find((el) => el.children.length === 0 && el.textContent.trim() === label && visible(el));
  for (let row = text; row && row !== document.body; row = row.parentElement) {
    const input = row.querySelector('input[type="range"]');
    if (input) return input;
  }
  return null;
};

// The title on the canvas, the one layer there is before the frame (its wrapper is as
// large as the photo).
const titleOnCanvas = () => document.querySelector("[data-editor-layer-wrapper] > div");

// The depth is the photo's, made in its panel; where the title is in it, the title's.
const behindSubject = {
  title: t("放到主体后面", "Behind the subject"),
  async run() {
    await click(() => document.querySelector('[data-layer-row="photo"]'));
    await click(byText("button", i18n.t("editor:text.depth.generate")));
    await waitFor(byText("button", i18n.t("editor:text.depth.ready")));
    await sleep(700);
    await click(titleOnCanvas);
    await slide(sliderOf(i18n.t("editor:text.depthPosition")), 1);
    await sleep(2200);
  },
};

const addFrame = {
  title: t("套一个相框", "Put it in a frame"),
  async run() {
    await click(insertButton("frame"));
    await sleep(800);
    for (const n of [2, 0]) {
      await click(frameTemplate(n));
      await sleep(2000);
    }
  },
};

// ── chapters, shared by the tours ──

const FOG = () => t("雾", "fog");
const ALBUM = () => t("起雾的早晨", "Foggy mornings");

// The photos in view, drawn. Out of sight in the page, the browser may leave
// them for later: not waited for long.
async function thumbnails() {
  const drawn = () => [...document.querySelectorAll('img[alt^="sample-"]')].filter(visible).every((img) => img.naturalWidth);
  await waitFor(drawn, 800).catch((error) => { if (error === STOP) throw error; });
}

async function inLibrary() {
  (await waitFor(byText("button", i18n.t("app:welcome.sample")), 30000)).click();
  await waitFor(card("sample-15"), 30000);
  seedSampleTags(zh());
  await thumbnails();
}

const rate = {
  title: t("给喜欢的打星", "Rate the keepers"),
  async run() {
    for (const [stem, stars] of [["sample-05", "5"], ["sample-10", "4"], ["sample-07", "5"]]) {
      await click(card(stem));
      await key(stars);
    }
    await sleep(800);
  },
};

// The filter bar is open from the start: these are its own controls.
async function inFilters() {
  await inLibrary();
  if (!filterStar(4)()) await click(filterToggle);
  await waitFor(filterStar(4));
}

const filterRated = {
  title: t("只看 4 星以上的", "Only four stars and up"),
  async run() {
    await click(filterStar(4));
    await sleep(2200);
  },
};

const lightbox = {
  title: t("打开大图，看拍摄信息", "Open it big, with the shot details"),
  async run() {
    await click(card("sample-07"), { double: true });
    await sleep(1200);
    const toggle = await waitFor(infoToggle);
    const wasOpen = toggle.getAttribute("aria-pressed") === "true";
    if (!wasOpen) await click(infoToggle);
    await sleep(2800);
    // Leave the visitor's own setting as it was.
    if (!wasOpen) await click(infoToggle);
    await key("Escape");
    await sleep(800);
  },
};

const search = {
  title: t("按标签找照片", "Find photos by tag"),
  async run() {
    await type(searchBox, FOG());
    await sleep(1800);
  },
};

const newAlbum = {
  title: t("建一个合集", "Make a collection"),
  async run() {
    await click(newCollection);
    await sleep(300);
    await type(null, ALBUM());
    await key("Enter");
    await waitFor(sidebarCollection(ALBUM()));
    await sleep(500);
  },
};

const fillAlbum = {
  title: t("把照片放进去", "Put the photos in"),
  async run() {
    await click(card("sample-02"));
    await key("a", { mod: true });
    await sleep(500);
    await click(card("sample-02"), { button: 2 });
    await hover(menuItem(i18n.t("nav:gallery.menu.addToFolder")));
    await click(submenuRow(ALBUM()));
    await sleep(600);
  },
};

const openAlbum = {
  title: t("打开合集", "Open it"),
  async run() {
    await clear(searchBox);
    await click(sidebarCollection(ALBUM()));
    await sleep(2500);
  },
};

// The hero's, in one chapter.
const collect = {
  title: t("放进合集", "Put them in a collection"),
  async run() {
    await newAlbum.run();
    await fillAlbum.run();
    await openAlbum.run();
  },
};

async function inSearch() {
  await inLibrary();
  await type(searchBox, FOG());
  await waitFor(() => !card("sample-15")());
  // Out of the field, or its suggestions stay open over the photos.
  document.activeElement?.blur();
}

async function inTags() {
  await inLibrary();
  await click(sidebarItem(i18n.t("nav:sidebar.tags")));
  await waitFor(tagButton(FOG()));
}

const browseTags = {
  title: t("按标签浏览", "Browse by tag"),
  async run() {
    await sleep(1200);
    await click(tagButton(FOG()));
    await sleep(2200);
  },
};

const addTag = {
  title: t("给照片加标签", "Tag a photo"),
  async run() {
    await click(card("sample-04"));
    await click(addTagButton);
    await sleep(300);
    await type(null, t("海", "sea"));
    await key("Enter");
    await sleep(2000);
  },
};

// The hero's overview, and one tour per home page section (?tour=): where it
// starts (out of sight) and what it shows from there.
const TOURS = {
  overview: [inLibrary, [rate, lightbox, search, collect]],
  library: [inFilters, [rate, filterRated, lightbox]],
  collections: [inSearch, [newAlbum, fillAlbum, openAlbum]],
  tags: [inTags, [browseTags, addTag]],
  "find-by-list": [inFindByList, [findByList, listToCollection]],
  collage: [inCollage, [changeLayout, shuffleCollage, changeRatio]],
  tools: [inText, [addText, behindSubject, addFrame]],
  ai: [inRepaint, [repaintGenerate, repaintCompare]],
  people: [inPeople, [peopleName, peopleOpen]],
  handwriting: [inHandwriting, [writingGenerate, writingAdd]],
  agent: [inTerminal, [agentAsk, agentWork]],
};

// How long each tour's own waits take (Chinese, English), for the progress the
// page shows: they differ in what is typed. e2e-web/04-site-demos.spec.js says
// when one no longer fits.
const LENGTHS = {
  overview: [34010, 35990],
  library: [18780, 18780],
  collections: [15250, 16870],
  tags: [10900, 11260],
  "find-by-list": [12360, 14280],
  collage: [19080, 19080],
  tools: [25642, 25642],
  ai: [11320, 11320],
  people: [19740, 21540],
  handwriting: [13990, 15250],
  agent: [13290, 16440],
};

const tourName = () => {
  const name = new URLSearchParams(location.search).get("tour");
  return TOURS[name] ? name : "overview";
};
const tourLength = () => LENGTHS[tourName()][zh() ? 0 : 1];

// Tells the page around how far the tour is, until it ends or is taken over.
function reportProgress() {
  const report = () => {
    if (stopped) { clearInterval(timer); return; }
    let now = played;
    for (const wait of waits) if (wait.counts) now += wait.done();
    parent?.postMessage(`afterframe-demo:progress:${Math.min(1, now / tourLength()).toFixed(4)}`, "*");
  };
  const timer = setInterval(report, 100);
  return () => clearInterval(timer);
}

async function play() {
  const [start, steps] = TOURS[tourName()];
  unseen = true;
  cursor.style.opacity = "0";
  await start();
  unseen = false;
  // What the setup left open has finished appearing.
  await Promise.race([
    Promise.allSettled(document.getAnimations().filter((a) => a.effect?.getComputedTiming().endTime < 1000).map((a) => a.finished)),
    sleep(300),
  ]);
  cursor.style.transform = `translate(${innerWidth * 0.5}px, ${innerHeight * 0.6}px)`;
  reveal();
  if (new URLSearchParams(location.search).has("poster")) { cursor.style.opacity = "0"; return; }
  // Ready before it's on screen: the page around says when.
  while (embedded && !allowed) await sleep(50, { counts: false });
  played = 0;
  const stopReporting = embedded ? reportProgress() : () => {};
  try {
    await sleep(300);
    for (const [i, step] of steps.entries()) {
      say(`${i + 1}/${steps.length} · ${step.title}`);
      await step.run();
    }
  } finally {
    stopReporting();
  }
  document.documentElement.dataset.demoPlayed = `${played}/${tourLength()}`;
  say(t("轮到你了", "Your turn"));
  parent?.postMessage("afterframe-demo:done", "*");
}

// In the site's page the button is the page's own (demo.js there: the app is
// scaled down, and ours would be too small), and there is no caption.
const embedded = window.parent !== window;
let allowed = false;
function say(text) { caption.textContent = text; }

// The curtain goes, and the page around fades the demo in.
function reveal() {
  curtain.style.opacity = "0";
  if (!stopped) cursor.style.opacity = "1";
  parent?.postMessage("afterframe-demo:ready", "*");
}

function takeOver() {
  if (stopped) return;
  stopped = true;
  for (const wait of waits) { clearTimeout(wait.timer); wait.reject(STOP); }
  waits.clear();
  cursor.style.opacity = "0";
  caption.style.opacity = "0";
  curtain.style.opacity = "0";
  parent?.postMessage("afterframe-demo:stopped", "*");
  if (embedded) return;
  replay = document.createElement("button");
  replay.className = "af-demo-replay";
  replay.textContent = t("重新播放", "Replay");
  replay.addEventListener("click", () => location.reload());
  document.body.append(replay);
}

// The page's theme (?theme=, then a message when the visitor switches it), on
// the document only: the app's own theme setting is the visitor's, and the
// web build at try/ shares it.
let theme = null;
function keepTheme() {
  const root = document.documentElement;
  const apply = () => { if (theme && root.dataset.theme !== theme) root.dataset.theme = theme; };
  // Against the app's own setting while the tour plays; the visitor may change it.
  new MutationObserver(() => { if (!stopped) apply(); }).observe(root, { attributes: true, attributeFilter: ["data-theme"] });
  const set = (value) => { if (value === "light" || value === "dark") { theme = value; apply(); } };
  set(new URLSearchParams(location.search).get("theme"));
  window.addEventListener("message", (event) => {
    if (String(event.data).startsWith("afterframe-demo:theme:")) set(event.data.split(":")[2]);
  });
}

export function startDirector() {
  if (embedded) stayPut();
  overlay();
  keepTheme();
  // Dev only: the steps by hand from the console, to work on a chapter.
  if (import.meta.env.DEV && new URLSearchParams(location.search).has("manual")) {
    window.__demo = { click, hover, key, type, clear, card, menuItem, submenuRow, sidebarCollection, newCollection, searchBox, seedSampleTags, waitFor, byText, sidebarItem, tagButton, addTagButton, insertButton, styleCard, addRepaintPhoto, fakeRepaint };
    return;
  }
  for (const type of ["pointerdown", "keydown", "wheel"]) {
    window.addEventListener(type, (event) => { if (event.isTrusted) takeOver(); }, { capture: true, passive: true });
  }
  window.addEventListener("message", (event) => {
    if (event.data === "afterframe-demo:takeover") takeOver();
    if (event.data === "afterframe-demo:play") allowed = true;
    if (event.data === "afterframe-demo:pause") pause();
    if (event.data === "afterframe-demo:resume") resume();
  });
  // Shown, not run: the visitor's own clicks get the made-earlier result too.
  const name = new URLSearchParams(location.search).get("tour");
  if (name === "ai" || name === "handwriting") fakeRepaint();
  if (name === "handwriting") fakeHandwriting();
  if (name === "people") fakePeople();
  if (name === "tools") fakeDepth();
  play().catch((error) => {
    if (error === STOP) return;
    console.warn(error);
    // Whatever the tour got to, the app is there to try.
    reveal();
    parent?.postMessage("afterframe-demo:done", "*");
  });
}
