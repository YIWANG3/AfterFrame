// Where the editor's right card can be, one name for each whichever build is measured:
// `tools`, a build with a rail of tools (getState().tool); `pages`, one whose card has modes
// and pages over the panel of what is selected (getState().mode); `rail`, such a one with the
// photo's rail beside it, where it is not as in `pages`. Of each: what setTool takes
// (`key`), what is selected first where the key alone does not say it (`select`), and the
// panel the card then shows (`panel`, its data-editor-panel; one of a list).
const SELECTED = ["artboard", "image", "instance", "layer", "group", "multi"];
// With the rail nothing selected has no panel.
const SELECTED_OR_NONE = ["artboard", "photo", "frame", "layer", "group", "multi", null];
const same = (key) => ({ tools: { key, panel: key }, pages: { key, panel: key } });
const PLACES = {
  crop: same("crop"),
  split: same("split"),
  lut: same("lut"),
  cutout: { tools: { key: "sticker", panel: "sticker" }, pages: { key: "cutout", panel: "cutout" } },
  repaint: { tools: { key: "ai", panel: "ai" }, pages: { key: "repaint", panel: "repaint" } },
  frames: { tools: { key: "frame", panel: "frame" }, pages: { key: "frames", panel: "frames" }, rail: { key: "frame", panel: "frame" } },
  // Where the templates are seen first.
  templates: { tools: { key: "frame", panel: "frame" }, pages: { key: "artboard", panel: "artboard" }, rail: { key: "frame", panel: "frame" } },
  stickers: { tools: { key: "sticker", panel: "sticker" }, pages: { key: "stickers", panel: "stickers" } },
  // Where the layers are edited: the Text tool; Properties, with whatever is selected.
  layers: { tools: { key: "text", panel: "text" }, pages: { key: "inspect", panel: SELECTED }, rail: { key: "inspect", panel: SELECTED_OR_NONE } },
  // Where the button to write by hand is: with the rail, in the panel of a text, to be selected.
  handwriting: { tools: { key: "text", panel: "text" }, pages: { key: "stickers", panel: "stickers" }, rail: { key: "inspect", panel: "layer" } },
  // The controls of the artboard: the Frame tool's; those of the photo on it (its corners),
  // which that tool had too.
  frame: { tools: { key: "frame", panel: "frame" }, pages: { key: "artboard", panel: "artboard" }, rail: { key: "frame", panel: "frame" } },
  photoStyle: { tools: { key: "frame", panel: "frame" }, pages: { key: "image", panel: "image" }, rail: { key: "photo", panel: "photo" } },
  // Properties, with the photo or the artboard selected.
  image: { tools: { key: "inspect", select: ["photo"], panel: "image" }, pages: { key: "image", panel: "image" }, rail: { key: "photo", panel: "photo" } },
  artboard: { tools: { key: "inspect", select: [], panel: "artboard" }, pages: { key: "artboard", panel: "artboard" } },
};

// window.__place in the page, for what is timed there: go(name); there(name), whether the
// card shows its panel; until(name, also), once it does and `also()` holds, looked at each
// frame: the time (performance.now()) of the first such frame. A frame can come before React
// has put up what go() asked for, with the panel left still shown: so it has to be there on
// the next one too. A place not reached in `ms` throws: a key a build no longer has must not
// come out as a slow switch.
async function installPlaces(window) {
  await window.evaluate((places) => {
    if (window.__place) return;
    let kind = null;
    const placeOf = (name) => {
      if (!places[name]) throw new Error(`There is no place ${name}: ${Object.keys(places).join(", ")}`);
      if (!kind) {
        const { mode, tool } = window.__afterframeTest.getState?.() ?? {};
        if (!mode && !tool) throw new Error("The editor is not open: it has no right card");
        kind = !mode ? "tools" : document.querySelector("[data-photo-rail]") ? "rail" : "pages";
      }
      return places[name][kind] ?? places[name].pages;
    };
    // A page can stay in the document hidden.
    const shown = () => [...document.querySelectorAll("[data-editor-panel]")].find((el) => !el.closest(".hidden"))?.dataset.editorPanel ?? null;
    const there = (name) => [placeOf(name).panel].flat().includes(shown());
    window.__place = {
      go(name) {
        const { key, select } = placeOf(name);
        if (select) window.__afterframeTest.selectLayers(select);
        window.__afterframeTest.setTool(key);
      },
      there,
      until(name, also = () => true, ms = 10000) {
        const t0 = performance.now();
        return new Promise((resolve, reject) => {
          let seen = null;
          const tick = () => {
            try {
              if (!there(name)) seen = null;
              else if (seen) return resolve(seen);
              else if (also()) seen = performance.now();
            } catch (error) {
              return reject(error);
            }
            if (performance.now() - t0 > ms) return reject(new Error(`The card is not at ${name} after ${ms} ms, or what was waited for there has not come: setTool(${JSON.stringify(placeOf(name).key)}), the panel shown is ${shown()}`));
            requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        });
      },
    };
  }, PLACES);
}

// The card taken to a place, and there.
async function goTo(window, name) {
  await installPlaces(window);
  await window.evaluate((place) => {
    window.__place.go(place);
    return window.__place.until(place).then(() => undefined);
  }, name);
}

module.exports = { installPlaces, goTo };
