// The right card's mode and page: every way in and out of them, what is landed before it, what
// is selected after it, and that a page is of the selection it was opened over and of one photo.

import { act, StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PHOTO_PAGES, locksLayers, panelShown, useRightCard } from "./useRightCard";

const PHOTO = "photo";
const CROP = { mode: "crop", selected: new Set() };
const SPLIT = { mode: "split", selected: new Set() };
const PROPERTIES = { mode: "properties", selected: new Set([PHOTO]) };
const button = (testid) => ({ dataset: { testid } });

function stubDocument() {
  const on = { addEventListener: () => {}, removeEventListener: () => {} };
  const document = { ...on, nodeType: 9 };
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", { ...on, document, HTMLIFrameElement: class {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  return { ...on, nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: document };
}

let root;
let props;
let card; // what the hook returned last
let selectedIds;
let select; // the editor's own way to select: the canvas, a layer put in, Escape
let log; // in order: ["land", to], ["hand", target, press]
let canSwitch;
function Host({ owner, opensIn }) {
  const [ids, setIds] = useState(new Set());
  selectedIds = ids;
  select = (next) => act(() => setIds(new Set(next)));
  card = useRightCard({
    owner, opensIn, photoId: PHOTO, selectedIds: ids, setSelectedIds: setIds,
    switchRef: { current: { canSwitch, land: ({ to }) => log.push(["land", to]) } },
    hand: (...given) => log.push(["hand", ...given]),
  });
  return null;
}
const show = (patch = {}) => {
  props = { ...props, ...patch };
  act(() => root.render(<StrictMode><Host {...props} /></StrictMode>));
};
const does = (action) => {
  let answer;
  act(() => { answer = action(card); });
  return answer;
};
const now = () => ({ mode: card.mode, page: card.page, isEntered: card.isEntered, selected: [...selectedIds] });
const landed = () => log.filter(([what]) => what === "land").map(([, to]) => to);
const handed = () => log.filter(([what]) => what === "hand").map(([, ...given]) => given);

beforeEach(() => {
  root = createRoot(stubDocument());
  props = { owner: "photo 1", opensIn: PROPERTIES };
  log = [];
  canSwitch = true;
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

describe("a photo opened", () => {
  it.each([
    ["to be cropped, with nothing selected", CROP, []],
    ["as it was saved, with the photo selected", PROPERTIES, [PHOTO]],
    ["in the Split it was saved from", SPLIT, []],
  ])("%s", (_name, opensIn, selected) => {
    show({ opensIn });
    expect(now()).toEqual({ mode: opensIn.mode, page: null, isEntered: false, selected });
    expect(log).toEqual([]);
  });

  it("after another begins anew, and lands nothing: what waits is the other's", () => {
    show();
    does(({ openPage }) => openPage("repaint"));
    expect(card.usedRepaint).toBe(true);
    log = [];
    show({ owner: "photo 2", opensIn: CROP });
    expect([now(), card.usedRepaint, card.pageRef.current, log])
      .toEqual([{ mode: "crop", page: null, isEntered: false, selected: [] }, false, null, []]);
  });

  it("again, after the editor was closed, begins anew; the same one asked for again changes nothing", () => {
    show();
    does(({ openMode }) => openMode("crop"));
    show({ opensIn: { ...PROPERTIES } });
    expect(card.mode).toBe("crop");
    show({ owner: null });
    show({ owner: "photo 1" });
    expect(card.mode).toBe("properties");
  });

  it("begins a second time once there is a picture, with what was selected since let go of", () => {
    show({ opensIn: CROP });
    select(["words"]);
    does(({ begin }) => begin());
    expect(now()).toEqual({ mode: "crop", page: null, isEntered: false, selected: [] });
    expect(log).toEqual([]);
  });
});

describe("each switch", () => {
  const FROM_PAGE = (key) => ({ openPage }) => openPage(key, { button: button(`image-${key}`) });
  it.each([
    ["Crop's Done", CROP, null, ({ back }) => back(), null],
    ["Split's way back", SPLIT, null, ({ back }) => back(), null],
    ["the LUT page's way back", PROPERTIES, FROM_PAGE("lut"), ({ back }) => back(), null],
    ["Crop opened", PROPERTIES, null, ({ openMode }) => openMode("crop"), "crop"],
    ["Split opened over the LUT page", PROPERTIES, FROM_PAGE("lut"), ({ openMode }) => openMode("split"), "split"],
    ["a page opened", PROPERTIES, null, ({ openPage }) => openPage("lut"), "lut"],
    ["a page opened over another", PROPERTIES, FROM_PAGE("lut"), ({ openPage }) => openPage("frames"), "frames"],
    ["what the insert bar does out of Crop", CROP, null, ({ toProperties }) => toProperties(), null],
    ["a row picked over a page", PROPERTIES, FROM_PAGE("lut"), ({ pick }) => pick(new Set(["words"])), null],
    ["a page closed by what it was open for", PROPERTIES, FROM_PAGE("frames"), ({ closePage, pageRef }) => closePage(pageRef.current), null],
  ])("%s lands what waits, once and before it; with a drag on or before the edit begins it does nothing", (_name, opensIn, first, action, to) => {
    show({ opensIn });
    if (first) does(first);
    const before = { ...now() };

    log = [];
    canSwitch = false;
    show();
    expect(does(action)).toBe(false);
    expect([now(), log]).toEqual([before, []]);

    canSwitch = true;
    show();
    expect(does(action)).toBe(true);
    expect(landed()).toEqual([to]);
    expect(log[0]).toEqual(["land", to]);
    expect(now()).not.toEqual(before);
  });
});

describe("Crop and Split", () => {
  it("left with nothing selected select the photo: Crop", () => {
    show({ opensIn: CROP });
    does(({ back }) => back());
    expect(now()).toEqual({ mode: "properties", page: null, isEntered: false, selected: [PHOTO] });
  });

  it("left with a layer selected keep it", () => {
    show({ opensIn: CROP });
    does(({ pick }) => pick(new Set(["words"])));
    expect(now()).toEqual({ mode: "crop", page: null, isEntered: false, selected: ["words"] });
    does(({ back }) => back());
    expect(now().selected).toEqual(["words"]);
  });

  it("left with nothing selected leave it so: Split, and what the insert bar does", () => {
    show({ opensIn: SPLIT });
    does(({ back }) => back());
    expect(now()).toEqual({ mode: "properties", page: null, isEntered: false, selected: [] });
    does(({ openMode }) => openMode("crop"));
    does(({ toProperties }) => toProperties());
    expect(now()).toEqual({ mode: "properties", page: null, isEntered: false, selected: [] });
  });

  it("are entered from a panel, not where the photo was opened in them", () => {
    show({ opensIn: CROP });
    does(({ openMode }) => openMode("crop"));
    expect(card.isEntered).toBe(false);
    does(({ back }) => back());
    does(({ openMode }) => openMode("crop"));
    expect(card.isEntered).toBe(true);
    does(({ back }) => back());
    expect(card.isEntered).toBe(false);
  });

  it("have no way back from the panel under everything", () => {
    show();
    expect(does(({ back }) => back())).toBe(false);
    expect(log).toEqual([]);
  });
});

describe("a page", () => {
  it.each([...PHOTO_PAGES])("of the photo selects it: %s", (key) => {
    show();
    select(["words"]);
    does(({ openPage }) => openPage(key));
    expect(now()).toEqual({ mode: "properties", page: key, isEntered: false, selected: [PHOTO] });
  });

  it.each(["frames", "stickers"])("of the insert bar keeps what is selected: %s", (key) => {
    show();
    select(["words"]);
    does(({ openPage }) => openPage(key));
    expect([card.page, [...selectedIds]]).toEqual([key, ["words"]]);
  });

  it("closes with the selection it was opened over, and is not there again with it", () => {
    show();
    does(({ openPage }) => openPage("lut"));
    select([PHOTO]); // another set of the same
    expect(card.page).toBe("lut");
    select(["words"]);
    expect([card.page, card.pageRef.current]).toEqual([null, null]);
    select([PHOTO]);
    expect(card.page).toBe(null);
  });

  it("stays over the photo's own row picked again, and closes over another", () => {
    show();
    does(({ openPage }) => openPage("cutout"));
    does(({ pick }) => pick(new Set([PHOTO])));
    expect(card.page).toBe("cutout");
    does(({ pick }) => pick((ids) => new Set([...ids, "words"])));
    expect([card.page, [...selectedIds]]).toEqual([null, [PHOTO, "words"]]);
  });

  it("of the repaint was used from then on, whatever closes it", () => {
    show();
    expect(card.usedRepaint).toBe(false);
    does(({ openPage }) => openPage("repaint"));
    does(({ pick }) => pick(new Set(["words"])));
    expect([card.page, card.usedRepaint]).toEqual([null, true]);
    does(({ openPage }) => openPage("lut")); // whose state is kept under another page too
    expect([card.page, card.usedRepaint]).toEqual(["lut", true]);
  });

  it("is closed by what it was open for only while it is the one open", () => {
    show();
    select([]);
    does(({ openPage }) => openPage("frames"));
    const first = card.pageRef.current;
    does(({ back }) => back());
    expect(does(({ closePage }) => closePage(first, new Set()))).toBe(false);
    does(({ openPage }) => openPage("frames"));
    expect(does(({ closePage }) => closePage(first, new Set()))).toBe(false);
    expect(card.page).toBe("frames");
    expect(does(({ closePage }) => closePage(null))).toBe(false);
  });

  it("closed so selects what is given, and else leaves the selection", () => {
    show();
    select(["words"]);
    does(({ openPage }) => openPage("frames"));
    does(({ closePage, pageRef }) => closePage(pageRef.current));
    expect([card.page, [...selectedIds]]).toEqual([null, ["words"]]);
    does(({ openPage }) => openPage("frames"));
    does(({ closePage, pageRef }) => closePage(pageRef.current, new Set()));
    expect([card.page, [...selectedIds]]).toEqual([null, []]);
  });
});

describe("two calls in one event", () => {
  it("see each other: out of Crop and onto a page, over the photo Crop selected", () => {
    show({ opensIn: CROP });
    does(({ back, openPage }) => {
      back();
      openPage("frames");
    });
    expect(now()).toEqual({ mode: "properties", page: "frames", isEntered: false, selected: [PHOTO] });
    expect(card.pageRef.current.ids).toEqual(new Set([PHOTO]));
  });

  it("see each other: a page opened and closed again by what it was open for", () => {
    show();
    expect(does(({ openPage, closePage, pageRef }) => [openPage("frames"), closePage(pageRef.current), closePage(pageRef.current)])).toEqual([true, true, false]);
    expect(card.page).toBe(null);
  });

  it("see each other: a second press of the way back is none", () => {
    show({ opensIn: CROP });
    expect(does(({ back }) => [back(), back()])).toEqual([true, false]);
    expect(landed()).toEqual([null]);
  });
});

describe("the keys' focus", () => {
  const row = button("image-lut");
  const backButton = button("panel-back");
  it("goes to a page's way back, and from it to the row the page was opened from", () => {
    show();
    does(({ openPage }) => openPage("lut", { button: row }));
    does(({ back }) => back({ button: backButton }));
    expect(handed()).toEqual([
      [{ panel: "lut", testId: "panel-back" }, { button: row }],
      [{ testId: "image-lut" }, { button: backButton }],
    ]);
  });

  it("goes to Crop's first control and Split's way back, and to the row again", () => {
    show();
    for (const [mode, testid] of [["crop", "image-crop"], ["split", "artboard-split"]]) {
      does(({ openMode }) => openMode(mode, { button: button(testid) }));
      does(({ back }) => back());
    }
    expect(handed()).toEqual([
      [{ panel: "crop", testId: null }, { button: button("image-crop") }],
      [{ testId: "image-crop" }, { button: undefined }],
      [{ panel: "split", testId: "panel-back" }, { button: button("artboard-split") }],
      [{ testId: "artboard-split" }, { button: undefined }],
    ]);
  });

  it("out of what the photo was opened in is the panel's to place, and so where a page closes by itself", () => {
    show({ opensIn: CROP });
    does(({ back }) => back());
    expect(handed()).toEqual([[{ testId: null }, { button: undefined }]]);
    log = [];
    does(({ openPage }) => openPage("lut"));
    log = [];
    does(({ pick }) => pick(new Set(["words"])));
    expect(handed()).toEqual([]);
  });
});

it("the panel shown is the mode's, or the page's, or that of what is selected", () => {
  expect(panelShown({ mode: "crop", page: null }, "image")).toBe("crop");
  expect(panelShown({ mode: "properties", page: "lut" }, "image")).toBe("lut");
  expect(panelShown({ mode: "properties", page: null }, "image")).toBe("image");
});

it("the layers are locked in Split alone", () => {
  expect(["properties", "crop", "split"].filter(locksLayers)).toEqual(["split"]);
});
