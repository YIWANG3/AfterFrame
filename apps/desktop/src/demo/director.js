// Plays a scripted tour of the real app: a drawn cursor glides to each
// control and the director fires the same pointer, mouse and key events a
// person would, so everything that happens is the app's own code. A caption
// names the chapter. The visitor takes over by clicking, pressing a key or
// scrolling inside the demo, or when the page around it says so
// (postMessage "afterframe-demo:takeover"); the tour stops where it is and
// the app is theirs.

import i18n from "../i18n";
import { cameraNames, seedSampleTags } from "./seed";
import { REPAINT_STEM, addRepaintPhoto, fakeRepaint } from "./fakeAi";
import { addPeoplePhotos, fakePeople } from "./fakePeople";
import { fakeHandwriting, handwritingDemo } from "./fakeHandwriting";
import { collectFog, line, openTerminal, showInApp, typeLine } from "./fakeAgent";

const STOP = Symbol("demo stopped");
const zh = () => i18n.language?.startsWith("zh");
const t = (cn, en) => (zh() ? cn : en);

let stopped = false;
let cursor;
let caption;
let replay;

// ── waiting ──

const sleep = (ms) => new Promise((resolve, reject) => {
  if (stopped) { reject(STOP); return; }
  setTimeout(() => (stopped ? reject(STOP) : resolve()), ms);
});

async function waitFor(find, timeout = 10000) {
  const until = Date.now() + timeout;
  for (;;) {
    const found = find();
    if (found) return found;
    if (Date.now() > until) throw new Error("demo: a step's target never appeared");
    await sleep(100);
  }
}

const byText = (selector, ...texts) => () =>
  [...document.querySelectorAll(selector)].find((el) => texts.includes(el.textContent.trim()) && visible(el));
const card = (stem) => () => {
  const img = document.querySelector(`img[alt="${stem}"]`);
  return img && visible(img) ? img : null;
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
    .af-demo-caption span { opacity: .6; margin-left: 10px; }
    .af-demo-caption:empty { opacity: 0; }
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
  document.body.append(cursor, caption);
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
  for (let i = 1; i <= steps; i += 1) {
    at.x = from.x + (dx * i) / steps;
    at.y = from.y + (dy * i) / steps;
    cursor.style.transform = `translate(${at.x}px, ${at.y}px)`;
    fire(target, PointerEvent, "pointermove", held);
    fire(target, MouseEvent, "mousemove", held);
    await sleep(22);
  }
  cursor.style.transition = "";
  fire(target, PointerEvent, "pointerup", { button: 0, buttons: 0 });
  fire(target, MouseEvent, "mouseup", { button: 0, buttons: 0 });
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
const editorTool = (labelKey) => () =>
  document.querySelector(`[data-editor-wheel-scope="toolbar"] button[title="${i18n.t(labelKey)}"]`);
const textPreset = (name) => () =>
  [...document.querySelectorAll("button")].find((el) => el.textContent.trim() === `Aa${name}` && visible(el));
// The frame panel's templates, named "Family · variant" (no-break spaces
// round the dot), the nth of those in view in their scrolling row.
const frameTemplate = (n) => () =>
  [...document.querySelectorAll("button")].filter((el) => {
    const r = el.getBoundingClientRect();
    return /·/.test(el.title) && visible(el) && r.left >= 0 && r.right <= innerWidth && !el.closest('[data-editor-wheel-scope="toolbar"]');
  })[n];

// The AI tool on the rail: the one that isn't locked and isn't a core tool.
const aiTool = () =>
  [...document.querySelectorAll('[data-editor-wheel-scope="toolbar"] button')].find((el) => /AI/.test(el.title) && !/·/.test(el.title));
// A style card in the repaint panel, by the start of its name.
const styleCard = (name) => () => {
  const label = [...document.querySelectorAll("button, [role=button]")].find((el) => el.textContent.trim().startsWith(name) && visible(el));
  return label || null;
};

const repaintOpen = {
  title: t("打开一张照片", "Open a photo"),
  async run() {
    await addRepaintPhoto();
    await click(card(REPAINT_STEM));
    await key("e");
    await sleep(1800);
    await click(aiTool);
    await sleep(1200);
  },
};

const repaintGenerate = {
  title: t("挑一种风格，生成", "Pick a style, generate"),
  async run() {
    await click(styleCard("Baroque"));
    await sleep(800);
    await click(byText("button", i18n.t("repaint:generate")));
    await sleep(4500);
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

const peopleScan = {
  title: t("在本机识别照片里的人", "Find the people, on your own machine"),
  async run() {
    await addPeoplePhotos();
    await sleep(800);
    await click(sidebarItem(i18n.t("nav:sidebar.people")));
    await sleep(900);
    await click(byTestId("people-scan"));
    await waitFor(personTile("linxi"));
    await sleep(1400);
  },
};

const peopleName = {
  title: t("给他们起名字", "Name them"),
  async run() {
    for (const [id, name] of [["linxi", t("林曦", "Lin Xi")], ["chenmo", t("陈默", "Chen Mo")]]) {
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
    await click(personTile("linxi"));
    await sleep(2000);
    await click(personTile("linxi"), { double: true });
    await sleep(3000);
  },
};

const writingOpen = {
  title: t("打开一张照片", "Open a photo"),
  async run() {
    await click(card(handwritingDemo().photo));
    await key("e");
    await sleep(1800);
    await click(editorTool("editor:overlay.tools.text"));
    await sleep(600);
  },
};

const writingGenerate = {
  title: t("写什么、什么风格", "The words and the style"),
  async run() {
    const demo = handwritingDemo();
    await click(() => document.querySelector(`button[title="${i18n.t("editor:text.addHandwriting")}"]`));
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

const agentAsk = {
  title: t("在终端里问 Agent", "Ask an agent in the terminal"),
  async run() {
    openTerminal();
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

const findByList = {
  title: t("贴入客户的编号清单", "Paste the client's list"),
  async run() {
    cameraNames();
    await sleep(800);
    await click(byTestId("find-list-open"));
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

const pickFour = {
  title: t("选几张照片", "Pick a few photos"),
  async run() {
    await click(card("sample-05"));
    for (const stem of ["sample-07", "sample-10", "sample-12"]) await click(card(stem), { meta: MAC, ctrl: !MAC });
    await sleep(600);
  },
};

const makeCollage = {
  title: t("排成一张拼图", "Lay them out as one"),
  async run() {
    await click(card("sample-12"), { button: 2 });
    await click(menuItem(i18n.t("nav:gallery.menu.collage")));
    await sleep(2500);
    for (let i = 0; i < 2; i++) {
      await click(byTestId("collage-shuffle"));
      await sleep(1800);
    }
  },
};

const openEditor = {
  title: t("打开编辑器", "Open the editor"),
  async run() {
    await click(card("sample-07"));
    await key("e");
    await sleep(2000);
  },
};

const addText = {
  title: t("加一行标题", "Add a title"),
  async run() {
    await click(editorTool("editor:overlay.tools.text"));
    await sleep(600);
    await click(textPreset("Dune"));
    await sleep(2200);
  },
};

const addFrame = {
  title: t("套一个相框", "Put it in a frame"),
  async run() {
    await click(editorTool("editor:overlay.tools.frame"));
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

// The hero glides to the welcome page's button; a section's tour starts on
// the library already open, so it begins with its own subject.
const openSamples = (glide) => ({
  // Only the hero's is a chapter of its own; a section's happens at once.
  title: glide ? t("打开样片图库", "Open the sample library") : null,
  async run() {
    const button = byText("button", i18n.t("app:welcome.sample"));
    if (glide) await click(button);
    else (await waitFor(button)).click();
    await waitFor(card("sample-01"), 30000);
    seedSampleTags(zh());
    await sleep(glide ? 1200 : 600);
  },
});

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

const onlyRated = {
  title: t("只看打过星的", "Only the rated ones"),
  async run() {
    await click(sidebarItem(i18n.t("nav:browse.rated")));
    await sleep(2000);
    await click(sidebarItem(i18n.t("nav:browse.all")));
    await sleep(600);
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

const collect = {
  title: t("放进合集", "Put them in a collection"),
  async run() {
    await click(newCollection);
    await sleep(300);
    await type(null, ALBUM());
    await key("Enter");
    await waitFor(sidebarCollection(ALBUM()));
    if (!searchBox()?.value) await type(searchBox, FOG());
    await click(card("sample-02"));
    await key("a", { mod: true });
    await sleep(500);
    await click(card("sample-02"), { button: 2 });
    await hover(menuItem(i18n.t("nav:gallery.menu.addToFolder")));
    await click(submenuRow(ALBUM()));
    await clear(searchBox);
    await click(sidebarCollection(ALBUM()));
    await sleep(2500);
  },
};

const browseTags = {
  title: t("按标签浏览", "Browse by tag"),
  async run() {
    await click(sidebarItem(i18n.t("nav:sidebar.tags")));
    await sleep(1500);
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

// The hero's overview, and one tour per home page section (?tour=).
function tour(name) {
  const tours = {
    overview: [openSamples(true), rate, lightbox, search, collect],
    library: [openSamples(false), rate, onlyRated, lightbox],
    collections: [openSamples(false), search, collect],
    tags: [openSamples(false), browseTags, addTag],
    "find-by-list": [openSamples(false), findByList, listToCollection],
    collage: [openSamples(false), pickFour, makeCollage],
    tools: [openSamples(false), openEditor, addText, addFrame],
    ai: [openSamples(false), repaintOpen, repaintGenerate, repaintCompare],
    people: [openSamples(false), peopleScan, peopleName, peopleOpen],
    handwriting: [openSamples(false), writingOpen, writingGenerate, writingAdd],
    agent: [openSamples(false), agentAsk, agentWork],
  };
  return tours[name] || tours.overview;
}

async function play() {
  const steps = tour(new URLSearchParams(location.search).get("tour"));
  const count = steps.filter((step) => step.title).length;
  let n = 0;
  for (const step of steps) {
    if (step.title) {
      n += 1;
      caption.innerHTML = `${n}/${count} · ${step.title}<span>${t("点击即可自己试", "Click to try it")}</span>`;
    }
    await step.run();
  }
  caption.innerHTML = t("轮到你了：点一下，自己试试", "Your turn: click to try it");
}

function takeOver() {
  if (stopped) return;
  stopped = true;
  cursor.style.opacity = "0";
  caption.style.opacity = "0";
  replay = document.createElement("button");
  replay.className = "af-demo-replay";
  replay.textContent = t("重新播放", "Replay");
  replay.addEventListener("click", () => location.reload());
  document.body.append(replay);
  parent?.postMessage("afterframe-demo:stopped", "*");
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
  overlay();
  keepTheme();
  // Dev only: the steps by hand from the console, to work on a chapter.
  if (import.meta.env.DEV && new URLSearchParams(location.search).has("manual")) {
    window.__demo = { click, hover, key, type, clear, card, menuItem, submenuRow, sidebarCollection, newCollection, searchBox, seedSampleTags, waitFor, byText, sidebarItem, tagButton, addTagButton, aiTool, styleCard, addRepaintPhoto, fakeRepaint };
    return;
  }
  for (const type of ["pointerdown", "keydown", "wheel"]) {
    window.addEventListener(type, (event) => { if (event.isTrusted) takeOver(); }, { capture: true, passive: true });
  }
  window.addEventListener("message", (event) => {
    if (event.data === "afterframe-demo:takeover") takeOver();
  });
  // Shown, not run: the visitor's own clicks get the made-earlier result too.
  const name = new URLSearchParams(location.search).get("tour");
  if (name === "ai" || name === "handwriting") fakeRepaint();
  if (name === "handwriting") fakeHandwriting();
  if (name === "people") fakePeople();
  parent?.postMessage("afterframe-demo:ready", "*");
  play().catch((error) => {
    if (error !== STOP) console.warn(error);
  });
}
