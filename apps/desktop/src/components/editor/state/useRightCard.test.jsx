// The right card's mode and page: every way in and out of them, what is landed before it, what
// is selected after it and where the keys' focus goes, and that a page is of the selection it was
// opened over and of one photo.

import { act, StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PHOTO_PAGES, locksLayers, panelShown, railKeyOf, useRightCard } from "./useRightCard";

const PHOTO = "photo";
const CROP = { mode: "crop", selected: new Set() };
const SPLIT = { mode: "split", selected: new Set() };
const PROPERTIES = { mode: "properties", selected: new Set([PHOTO]) };
const NOTHING = { mode: "properties", selected: new Set() };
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
// Whether a page of the photo's is of what is selected: the LUT's is of an added picture.
const keeps = (key, ids) => key === "lut" && ids.size === 1 && ids.has("cat");
function Host({ owner, opensIn }) {
  const [ids, setIds] = useState(new Set());
  selectedIds = ids;
  select = (next) => act(() => setIds(new Set(next)));
  card = useRightCard({
    owner, opensIn, photoId: PHOTO, selectedIds: ids, setSelectedIds: setIds, keeps,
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
const now = () => ({ mode: card.mode, page: card.page, selected: [...selectedIds] });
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
    expect(now()).toEqual({ mode: opensIn.mode, page: null, selected });
    expect(log).toEqual([]);
  });

  it("after another begins anew, and lands nothing: what waits is the other's", () => {
    show();
    does(({ openPage }) => openPage("repaint"));
    expect(card.usedRepaint).toBe(true);
    log = [];
    show({ owner: "photo 2", opensIn: CROP });
    expect([now(), card.usedRepaint, log]).toEqual([{ mode: "crop", page: null, selected: [] }, false, []]);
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
    expect(now()).toEqual({ mode: "crop", page: null, selected: [] });
    expect(log).toEqual([]);
  });
});

describe("each switch", () => {
  const FROM = (key) => ({ openPage }) => openPage(key);
  it.each([
    ["Crop's Done", CROP, null, ({ back }) => back(), null],
    ["Split's Done", SPLIT, null, ({ back }) => back(), null],
    ["the LUT page's Done", PROPERTIES, FROM("lut"), ({ back }) => back(), null],
    ["Crop opened", PROPERTIES, null, ({ openMode }) => openMode("crop"), "crop"],
    ["Split opened over the LUT page", PROPERTIES, FROM("lut"), ({ openMode }) => openMode("split"), "split"],
    ["Split opened from Crop", CROP, null, ({ openMode }) => openMode("split"), "split"],
    ["a page opened", PROPERTIES, null, ({ openPage }) => openPage("lut"), "lut"],
    ["a page opened over another", PROPERTIES, FROM("lut"), ({ openPage }) => openPage("stickers"), "stickers"],
    ["a page opened from Crop", CROP, null, ({ openPage }) => openPage("cutout"), "cutout"],
    ["what the insert bar does out of Crop", CROP, null, ({ toProperties }) => toProperties(), null],
    ["a row picked over a page", PROPERTIES, FROM("lut"), ({ pick }) => pick(new Set(["words"])), null],
    ["a row picked in Crop", CROP, null, ({ pick }) => pick(new Set(["words"])), null],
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
  it.each([["Crop", CROP], ["Split", SPLIT]])("left with nothing selected leave it so: %s", (_name, opensIn) => {
    for (const leave of [({ back }) => back(), ({ toProperties }) => toProperties()]) {
      show({ owner: `${leave}`, opensIn });
      does(leave);
      expect(now()).toEqual({ mode: "properties", page: null, selected: [] });
    }
  });

  it("opened over a layer keep it selected, and leave it so", () => {
    show();
    select(["words"]);
    does(({ openMode }) => openMode("crop"));
    expect(now()).toEqual({ mode: "crop", page: null, selected: ["words"] });
    does(({ openMode }) => openMode("split"));
    does(({ back }) => back());
    expect(now()).toEqual({ mode: "properties", page: null, selected: ["words"] });
  });

  it("are left for the panel of a row that is picked", () => {
    for (const opensIn of [CROP, SPLIT]) {
      show({ owner: opensIn.mode, opensIn });
      does(({ pick }) => pick(new Set(["words"])));
      expect(now()).toEqual({ mode: "properties", page: null, selected: ["words"] });
    }
  });

  it("opened again are as they are", () => {
    show({ opensIn: CROP });
    expect(does(({ openMode }) => openMode("crop"))).toBe(true);
    expect(now()).toEqual({ mode: "crop", page: null, selected: [] });
  });

  it("have nothing to go back to in the panel of what is selected", () => {
    show();
    expect(does(({ back }) => back())).toBe(false);
    expect(log).toEqual([]);
  });
});

describe("a page", () => {
  it.each([...PHOTO_PAGES])("of the photo selects it while it is open, and then what was selected before: %s", (key) => {
    for (const before of [["words"], ["words", "leaf"], []]) {
      show();
      select(before);
      does(({ openPage }) => openPage(key));
      expect(now()).toEqual({ mode: "properties", page: key, selected: [PHOTO] });
      does(({ back }) => back());
      expect(now()).toEqual({ mode: "properties", page: null, selected: before });
    }
  });

  it("of the photo opened from another of its pages goes back to what was selected before the first", () => {
    show();
    select(["words"]);
    for (const key of ["cutout", "lut", "repaint"]) {
      does(({ openPage }) => openPage(key));
      expect(now()).toEqual({ mode: "properties", page: key, selected: [PHOTO] });
    }
    does(({ back }) => back());
    expect(now().selected).toEqual(["words"]);
  });

  // The LUT's (keeps): the others are of the photo whatever is selected.
  it("that is of the added picture selected keeps it; the next of the photo alone selects that", () => {
    show();
    select(["cat"]);
    does(({ openPage }) => openPage("lut"));
    expect(now()).toEqual({ mode: "properties", page: "lut", selected: ["cat"] });
    does(({ openPage }) => openPage("cutout"));
    expect(now()).toEqual({ mode: "properties", page: "cutout", selected: [PHOTO] });
    does(({ openPage }) => openPage("lut")); // back to the picture it was of
    expect(now()).toEqual({ mode: "properties", page: "lut", selected: ["cat"] });
    does(({ back }) => back());
    expect(now()).toEqual({ mode: "properties", page: null, selected: ["cat"] });
  });

  it("of the stickers keeps what is selected, open and closed", () => {
    for (const before of [["words"], []]) {
      show();
      select(before);
      does(({ openPage }) => openPage("stickers"));
      expect(now()).toEqual({ mode: "properties", page: "stickers", selected: before });
      does(({ back }) => back());
      expect(now()).toEqual({ mode: "properties", page: null, selected: before });
    }
  });

  it("of the photo left for a mode or for the stickers has what was selected before it again", () => {
    for (const before of [["words"], []]) {
      for (const [leave, is] of [
        [({ openMode }) => openMode("crop"), { mode: "crop", page: null }],
        [({ openMode }) => openMode("split"), { mode: "split", page: null }],
        [({ openPage }) => openPage("stickers"), { mode: "properties", page: "stickers" }],
      ]) {
        show();
        select(before);
        does(({ openPage }) => openPage("repaint"));
        does(leave);
        expect(now()).toEqual({ ...is, selected: before });
        does(({ back }) => back());
        expect(now()).toEqual({ mode: "properties", page: null, selected: before });
      }
    }
  });

  it("closes with the selection it was opened over, and is not there again with it", () => {
    show();
    does(({ openPage }) => openPage("lut"));
    select([PHOTO]); // another set of the same
    expect(card.page).toBe("lut");
    select(["words"]);
    expect(card.page).toBe(null);
    select([PHOTO]);
    expect(card.page).toBe(null);
  });

  it("closes over any row picked, the photo's own too: that shows its panel", () => {
    show();
    does(({ openPage }) => openPage("cutout"));
    does(({ pick }) => pick(new Set([PHOTO])));
    expect(now()).toEqual({ mode: "properties", page: null, selected: [PHOTO] });
    does(({ openPage }) => openPage("cutout"));
    does(({ pick }) => pick((ids) => new Set([...ids, "words"])));
    expect(now()).toEqual({ mode: "properties", page: null, selected: [PHOTO, "words"] });
  });

  it("gives way to Crop and Split, and is not there after them", () => {
    show();
    for (const mode of ["crop", "split"]) {
      does(({ openPage }) => openPage("lut"));
      does(({ openMode }) => openMode(mode));
      expect([card.mode, card.page]).toEqual([mode, null]);
      does(({ back }) => back());
      expect([card.mode, card.page]).toEqual(["properties", null]);
    }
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
});

describe("two calls in one event", () => {
  it("see each other: out of Crop and onto a page", () => {
    show({ opensIn: CROP });
    does(({ back, openPage }) => {
      back();
      openPage("cutout");
    });
    expect(now()).toEqual({ mode: "properties", page: "cutout", selected: [PHOTO] });
    does(({ back }) => back());
    expect(now()).toEqual({ mode: "properties", page: null, selected: [] });
  });

  it("see each other: a row picked, by what the one before it picked", () => {
    show({ opensIn: NOTHING });
    does(({ pick }) => {
      pick(new Set(["words"]));
      pick((ids) => new Set([...ids, "leaf"]));
    });
    expect(now().selected).toEqual(["words", "leaf"]);
  });

  it("see each other: a second press of Done is none", () => {
    show({ opensIn: CROP });
    expect(does(({ back }) => [back(), back()])).toEqual([true, false]);
    expect(landed()).toEqual([null]);
  });
});

describe("the keys' focus", () => {
  const DONE = button("panel-done");

  it("stays on the button that opens a mode or a page: it is there still", () => {
    show();
    for (const mode of ["crop", "split"]) does(({ openMode }) => openMode(mode));
    for (const page of [...PHOTO_PAGES, "stickers"]) does(({ openPage }) => openPage(page));
    expect(handed()).toEqual([]);
  });

  it.each([
    ...["crop", "split"].map((mode) => [mode, ({ openMode }) => openMode(mode), `tool-${mode}`]),
    ...[...PHOTO_PAGES].map((page) => [page, ({ openPage }) => openPage(page), `tool-${page}`]),
    ["stickers", ({ openPage }) => openPage("stickers"), "insert-sticker"],
  ])("goes from Done to the button that opens it: %s", (_name, open, testId) => {
    show();
    does(open);
    does(({ back }) => back({ button: DONE }));
    expect(handed()).toEqual([[{ testId }, { button: DONE }]]);
  });

  it("out of what the photo was opened in goes to its button too", () => {
    show({ opensIn: CROP });
    does(({ back }) => back());
    expect(handed()).toEqual([[{ testId: "tool-crop" }, { button: undefined }]]);
  });

  it("is where it is as a page or a mode closes for a row picked, or for something put in", () => {
    for (const close of [({ pick }) => pick(new Set(["words"])), ({ toProperties }) => toProperties()]) {
      for (const open of [({ openPage }) => openPage("lut"), ({ openMode }) => openMode("crop")]) {
        show();
        does(open);
        does(close);
      }
    }
    expect(handed()).toEqual([]);
  });
});

it("the panel shown is the mode's, or the page's, or that of what is selected, or none", () => {
  expect(panelShown({ mode: "crop", page: null }, "photo")).toBe("crop");
  expect(panelShown({ mode: "crop", page: null }, null)).toBe("crop");
  expect(panelShown({ mode: "properties", page: "lut" }, "photo")).toBe("lut");
  expect(panelShown({ mode: "properties", page: "stickers" }, null)).toBe("stickers");
  expect(panelShown({ mode: "properties", page: null }, "photo")).toBe("photo");
  expect(panelShown({ mode: "properties", page: null }, null)).toBe(null);
});

it("the rail's button that is on is the one of the panel shown, and none with a layer's, the photo's, the artboard's or the stickers'", () => {
  const ON = ["crop", "frame", "lut", "cutout", "repaint", "split"];
  expect(ON.map(railKeyOf)).toEqual(ON);
  for (const panel of ["photo", "artboard", "layer", "group", "multi", "stickers", null]) expect(railKeyOf(panel), panel).toBe(null);
});

it("the layers are locked in Split alone", () => {
  expect(["properties", "crop", "split"].filter(locksLayers)).toEqual(["split"]);
});
