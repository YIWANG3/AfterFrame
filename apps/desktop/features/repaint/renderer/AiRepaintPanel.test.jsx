// The panel's repaint, from the press to its end, and its list of versions: the
// real panel on react-dom, the main process and the editor played by the test.

import { act, createRef, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyAiStyleChange } from "../../../shared/aiStyles.mjs";
import AiRepaintPanel from "./AiRepaintPanel";

const api = vi.hoisted(() => ({
  getAiStyles: null,
  updateAiStyles: null,
  startAiRepaint: null,
  getAiRepaintStatus: null,
  listRepaintHistory: null,
}));
const chosen = vi.hoisted(() => ({ style: "oil" }));
const fields = vi.hoisted(() => ({})); // the text fields by their placeholders: the props they have last
// The names of the versions in words, every other key as it is, with the name it is said of.
const NAMES = {
  "image.versions.original": () => "Original",
  "image.versions.repaint": ({ number }) => `Repaint ${number}`,
  "image.versions.repaintAt": ({ at }) => `Repaint of ${at.toISOString()}`,
};
const said = (key, values) => NAMES[key]?.(values) ?? (values?.name ? `${key} ${values.name}` : key);
const language = vi.hoisted(() => ({ language: "en" })); // the app's, whatever the system's is
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: said, i18n: language }) }));
vi.mock("../../../src/api", () => ({ default: api }));
vi.mock("../../../src/ui", async () => ({
  Button: (await vi.importActual("../../../src/ui/Button")).default,
  Checkbox: () => null, Chip: () => null, Modal: ({ children }) => children, Select: () => null, SliderRow: () => null,
  TextArea: (props) => { fields[props.placeholder] = props; return null; }, TextInput: (props) => { fields[props.placeholder] = props; return null; },
}));
vi.mock("../../../src/hooks/usePref", () => ({ usePref: (key, fallback) => [key === "repaint.style" ? chosen.style : fallback, () => {}] }));
vi.mock("./providers", () => ({ ProviderModal: () => null, has4K: () => true }));
vi.mock("./preferences", () => {
  const providers = { prefs: { providers: [{ id: "p1", type: "openai", name: "Mine" }], activeProvider: "p1", selectedModels: { p1: "m1" } }, configured: { p1: true }, listing: {} };
  return {
    useRepaintPanelProviders: () => providers, modelsFor: () => [{ id: "m1", name: "M1" }],
    activateProvider: () => {}, selectModel: () => {}, saveProvider: () => {}, removeProvider: () => {},
  };
});

// Just enough of a document for react-dom to build the panel in, and to read it
// back from.
class FakeNode {
  constructor(tag, document) {
    Object.assign(this, { nodeType: 1, nodeName: tag, tagName: tag, ownerDocument: document, style: {}, attributes: {}, childNodes: [], data: "" });
    this.namespaceURI = "http://www.w3.org/1999/xhtml";
  }

  // Nothing here has a place or a size.
  get children() { return this.childNodes; }
  getBoundingClientRect() { return { left: 0, right: 0 }; }
  addEventListener() {}
  removeEventListener() {}
  appendChild(child) { this.insertBefore(child, null); }
  insertBefore(child, before) {
    this.removeChild(child);
    const at = before ? this.childNodes.indexOf(before) : this.childNodes.length;
    this.childNodes.splice(at, 0, child);
  }

  removeChild(child) { this.childNodes = this.childNodes.filter((node) => node !== child); }
  setAttribute(name, value) { this.attributes[name] = value; }
  removeAttribute(name) { delete this.attributes[name]; }
  set textContent(text) { this.childNodes = text ? [{ nodeType: 3, data: text }] : []; }
}
function stubDocument() {
  const document = { nodeType: 9, addEventListener: () => {}, removeEventListener: () => {} };
  Object.assign(document, {
    createElement: (tag) => new FakeNode(tag.toUpperCase(), document),
    createElementNS: (ns, tag) => new FakeNode(tag, document),
    createTextNode: (data) => ({ nodeType: 3, data, set nodeValue(text) { this.data = text; } }),
  });
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", { document, addEventListener: () => {}, removeEventListener: () => {}, HTMLIFrameElement: class {}, setTimeout, clearTimeout });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  return document;
}

const textOf = (node) => (node.nodeType === 3 ? node.data : node.childNodes.map(textOf).join(""));
const all = (node) => (node.nodeType === 3 ? [] : [node, ...node.childNodes.flatMap(all)]);
const propsOf = (node) => node[Object.keys(node).find((key) => key.startsWith("__reactProps$"))];

let container;
let root;
let editor; // what the panel is given, and what it says back
const panel = (props) => (
  <AiRepaintPanel inputPath="/photos/v2.png" outputBasePath="/photos/shot.jpg" originAssetId="shot" versions={[]} unreadable={[]} onCompareChange={() => {}} {...editor} {...props} />
);
const show = (props) => act(async () => root.render(panel(props)));
const hide = () => act(async () => root.render(null));
const shown = () => textOf(container);
const buttons = () => all(container).filter((node) => node.nodeName === "BUTTON");
const generateButton = () => buttons().find((node) => /^generat(e|ing)$/.test(textOf(node)));
const versionButtons = () => buttons().filter((node) => node.attributes["data-testid"] === "repaint-version");
const press = (button) => act(async () => { propsOf(button).onClick(); });
const generate = () => press(generateButton());
// The job the app leaves the telling of to the panel.
const followed = () => editor.followed.current && editor.followed.current.jobId;
// Until the panel has asked for the job's status once more.
const poll = () => act(async () => { await vi.advanceTimersByTimeAsync(1500); });

const of = (assetId) => ({ assetId, path: `/photos/${assetId}.jpg` });
const running = (jobId, origin = of("shot"), over) => ({ jobId, running: true, status: "running", origin, result: null, error: null, ...over });
const done = (jobId) => ({ jobId, running: false, status: "succeeded", origin: of("shot"), result: { asset_id: `asset ${jobId}`, output_path: `/photos/${jobId}.png` } });
const failed = (jobId, error) => ({ jobId, running: false, status: "failed", origin: of("shot"), result: {}, error });
const none = { jobId: null, running: false, status: null, origin: null };

let jobs; // what the main process says of each job, and of the latest
beforeEach(() => {
  vi.useFakeTimers();
  container = new FakeNode("DIV", stubDocument());
  root = createRoot(container);
  editor = { onStarted: vi.fn(), onResult: vi.fn(), onUse: vi.fn(), followed: createRef() };
  jobs = { latest: none, r1: running("r1") };
  api.getAiStyles = vi.fn(async () => [{ id: "oil", name: "Oil", prompt: "as an oil painting" }]);
  api.updateAiStyles = vi.fn(async () => {});
  api.startAiRepaint = vi.fn(async () => running("r1"));
  api.getAiRepaintStatus = vi.fn(async ({ jobId = "latest" } = {}) => {
    if (jobs[jobId] instanceof Error) throw jobs[jobId];
    return jobs[jobId] ?? none;
  });
  api.listRepaintHistory = vi.fn(async () => []);
  language.language = "en";
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("a repaint started here", () => {
  it("is made of the version in use, of the photo, and handed on once when it is done", async () => {
    await show();
    await generate();
    expect(api.startAiRepaint).toHaveBeenCalledTimes(1);
    expect(api.startAiRepaint.mock.calls[0][0]).toMatchObject({
      sourcePath: "/photos/v2.png", outputBasePath: "/photos/shot.jpg", originAssetId: "shot", prompt: "as an oil painting", provider: "p1", providerType: "openai", model: "m1",
    });
    expect(editor.onStarted.mock.calls).toEqual([[{ jobId: "r1" }]]);
    expect(textOf(generateButton())).toBe("generating");
    expect(shown()).not.toContain("photoRepainting");

    await poll();
    expect(editor.onResult).not.toHaveBeenCalled();
    jobs.r1 = done("r1");
    api.listRepaintHistory.mockClear();
    await poll();
    expect(editor.onResult.mock.calls).toEqual([[{ jobId: "r1", assetId: "asset r1", path: "/photos/r1.png" }]]);
    expect(api.listRepaintHistory.mock.calls).toEqual([["/photos/shot.jpg"]]);
    expect(textOf(generateButton())).toBe("generate");
    await poll();
    expect(editor.onResult).toHaveBeenCalledTimes(1);
  });

  // In dev each effect is run, undone and run again.
  it("goes through in StrictMode", async () => {
    await act(async () => root.render(<StrictMode>{panel()}</StrictMode>));
    await generate();
    expect(followed()).toBe("r1");
    jobs.r1 = done("r1");
    await poll();
    expect(editor.onResult).toHaveBeenCalledTimes(1);
  });

  it("can't be started twice, and the button keeps the keys' focus", async () => {
    await show();
    await generate();
    await generate();
    expect(api.startAiRepaint).toHaveBeenCalledTimes(1);
    expect(generateButton().attributes).toHaveProperty("aria-disabled");
    expect(generateButton().attributes).not.toHaveProperty("disabled");
  });

  it("waits for a picture to send", async () => {
    await show({ inputPath: null });
    await generate();
    expect(api.startAiRepaint).not.toHaveBeenCalled();
    expect(generateButton().attributes).toHaveProperty("aria-disabled");
    await show();
    await generate();
    expect(api.startAiRepaint).toHaveBeenCalledTimes(1);
  });

  it("is asked about again when its status is not known", async () => {
    await show();
    await generate();
    jobs.r1 = new Error("sidecar restarted");
    await poll();
    expect(textOf(generateButton())).toBe("generating");
    jobs.r1 = done("r1");
    await poll();
    expect(editor.onResult).toHaveBeenCalledTimes(1);
  });

  it("says what went wrong, and that the app needn't: until the panel is closed", async () => {
    await show();
    await generate();
    expect(followed()).toBe("r1");
    jobs.r1 = failed("r1", "HTTP 503: overloaded");
    await poll();
    expect(shown()).toContain("HTTP 503: overloaded");
    expect(editor.onResult).not.toHaveBeenCalled();
    // The app may hear of it only now.
    expect(followed()).toBe("r1");
    await hide();
    expect(followed()).toBeNull();
  });

  it("says a failure without words of its own too", async () => {
    await show();
    await generate();
    jobs.r1 = failed("r1", null);
    await poll();
    expect(shown()).toContain("failed");
  });

  it("says why it did not start, in the main process's words, and can be tried again", async () => {
    api.startAiRepaint.mockRejectedValueOnce(new Error("Error invoking remote method 'workspace:ai-repaint-start': Error: No API token configured for provider."));
    await show();
    await generate();
    const alert = all(container).find((node) => node.attributes.role === "alert");
    expect(textOf(alert)).toBe("No API token configured for provider.");
    expect(editor.onStarted).not.toHaveBeenCalled();
    await generate();
    expect(shown()).not.toContain("No API token");
    expect(textOf(generateButton())).toBe("generating");
  });

  it("is only a version of its photo when the editor was closed before it was done", async () => {
    let answer;
    api.startAiRepaint.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    await show();
    await generate();
    await hide();
    // The app is told all the same: it follows the job, and tells a failure.
    await act(async () => answer(running("r1")));
    expect(editor.onStarted).toHaveBeenCalledTimes(1);
    expect(followed()).toBeNull();
    jobs.r1 = done("r1");
    await poll();
    expect(editor.onResult).not.toHaveBeenCalled();
  });
});

describe("a repaint started elsewhere", () => {
  it("is shown when it is this photo's, as it was running before the photo was opened, and its result only listed", async () => {
    jobs.latest = jobs.r1;
    await show();
    expect(shown()).toContain("photoRepainting");
    expect(textOf(generateButton())).toBe("generating");
    expect(followed()).toBe("r1");
    jobs.r1 = done("r1");
    api.listRepaintHistory.mockResolvedValue([{ asset_id: "asset r1", output_path: "/photos/r1.png" }]);
    await poll();
    expect(shown()).not.toContain("photoRepainting");
    expect(shown()).toContain("r1.png");
    expect(editor.onResult).not.toHaveBeenCalled();
  });

  // An agent's: the app hears of it, and says of which photo it is.
  const hears = async (props) => {
    await show();
    jobs.latest = jobs.r1;
    await show({ repaintingAssetId: "shot", ...props });
  };
  const listed = () => api.listRepaintHistory.mockResolvedValue([{ asset_id: "asset r1", output_path: "/photos/r1.png" }]);

  it("is shown when it is asked for while the panel is there, and its result only listed", async () => {
    await hears();
    expect(shown()).toContain("photoRepainting");
    expect(textOf(generateButton())).toBe("generating");
    expect(followed()).toBe("r1");
    jobs.r1 = jobs.latest = done("r1");
    listed();
    await poll();
    // The app hears of the end a little later.
    expect(shown()).not.toContain("photoRepainting");
    expect(shown()).toContain("r1.png");
    api.listRepaintHistory.mockClear();
    await poll();
    await show();
    await poll();
    expect(textOf(generateButton())).toBe("generate");
    expect(api.listRepaintHistory).not.toHaveBeenCalled();
    expect(editor.onResult).not.toHaveBeenCalled();
    expect(editor.onStarted).not.toHaveBeenCalled();
  });

  it("is followed behind another tool too, and shown there when that is left while it runs", async () => {
    await hears({ followed: null });
    expect(followed()).toBeNull();
    await show({ repaintingAssetId: "shot" });
    expect(shown()).toContain("photoRepainting");
    expect(followed()).toBe("r1");
  });

  it("is listed when it was over before it could be asked about", async () => {
    await show();
    jobs.latest = done("r1");
    listed();
    await show({ repaintingAssetId: "shot" });
    expect(shown()).toContain("r1.png");
    expect(shown()).not.toContain("photoRepainting");
    expect(editor.onResult).not.toHaveBeenCalled();
  });

  it("is asked about until it is known, and so is the one after it", async () => {
    await show();
    jobs.latest = new Error("sidecar restarted");
    await show({ repaintingAssetId: "shot" });
    expect(shown()).not.toContain("photoRepainting");
    jobs.latest = jobs.r1;
    await poll();
    expect(shown()).toContain("photoRepainting");
    // Between two of the app's own looks: to it, one repaint goes on.
    jobs.r1 = done("r1");
    jobs.latest = jobs.r2 = running("r2");
    await poll();
    expect(shown()).toContain("photoRepainting");
    expect(followed()).toBe("r2");
  });

  it("is no matter of this panel when the app hears of another photo's", async () => {
    await show();
    jobs.latest = running("r9", of("other"));
    await show({ repaintingAssetId: "other" });
    await poll();
    expect(shown()).not.toContain("epainting");
    expect(textOf(generateButton())).toBe("generate");
    expect(followed()).toBeNull();
  });

  it("does not hide one that is being started here", async () => {
    let answer;
    api.startAiRepaint.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    await show();
    await generate();
    jobs.latest = jobs.r1;
    await show({ repaintingAssetId: "shot" });
    expect(shown()).not.toContain("photoRepainting");
    await act(async () => answer(running("r1")));
    jobs.r1 = done("r1");
    await poll();
    expect(editor.onResult).toHaveBeenCalledTimes(1);
  });

  describe("that fails", () => {
    const fails = async () => {
      jobs.r1 = jobs.latest = failed("r1", "HTTP 503: overloaded");
      await poll();
    };

    it("is said here where the panel is in front, in place of what was said before it", async () => {
      api.startAiRepaint.mockRejectedValueOnce(new Error("No API token configured for provider."));
      await show();
      await generate();
      jobs.latest = jobs.r1;
      await show({ repaintingAssetId: "shot" });
      expect(shown()).toContain("photoRepainting");
      await fails();
      expect(shown()).not.toContain("No API token");
      expect(shown()).toContain("HTTP 503: overloaded");
      expect(followed()).toBe("r1");
    });

    // The editor can be closed before the panel would have asked again.
    it("is said here as soon as the app hears of it, once", async () => {
      await hears();
      api.listRepaintHistory.mockClear();
      jobs.r1 = jobs.latest = failed("r1", "HTTP 503: overloaded");
      await act(async () => editor.followed.current.failed("HTTP 503: overloaded"));
      expect(shown()).toContain("HTTP 503: overloaded");
      expect(shown()).not.toContain("photoRepainting");
      expect(api.listRepaintHistory).toHaveBeenCalledTimes(1);
      await act(async () => editor.followed.current.failed("HTTP 503: overloaded"));
      await poll();
      expect(api.listRepaintHistory).toHaveBeenCalledTimes(1);
    });

    // An agent asks again at once.
    it("stays said while the next one runs, until that is done", async () => {
      await hears();
      jobs.r1 = failed("r1", "HTTP 503: overloaded");
      jobs.latest = jobs.r2 = running("r2");
      await poll();
      expect(shown()).toContain("HTTP 503: overloaded");
      expect(shown()).toContain("photoRepainting");
      jobs.r2 = jobs.latest = done("r2");
      await poll();
      expect(shown()).not.toContain("HTTP 503");
    });

    it("is not left said when the app has said that of the next one", async () => {
      await hears();
      jobs.r1 = failed("r1", "HTTP 503: overloaded");
      jobs.latest = jobs.r2 = running("r2");
      await poll();
      await show({ repaintingAssetId: "shot", followed: null });
      jobs.r2 = jobs.latest = failed("r2", "HTTP 401: no such key");
      await poll();
      await show({ repaintingAssetId: "shot" });
      expect(shown()).not.toContain("HTTP");
    });

    it("is the app's to say where another tool is, though the panel is opened before it does", async () => {
      await hears({ followed: null });
      await fails();
      await show({ repaintingAssetId: "shot" });
      expect(shown()).not.toContain("HTTP 503");
      expect(followed()).toBeNull();
    });

    it("is the app's too where another tool was chosen since the panel last asked", async () => {
      await hears();
      await show({ repaintingAssetId: "shot", followed: null });
      expect(followed()).toBeNull();
      await fails();
      await show({ repaintingAssetId: "shot" });
      expect(shown()).not.toContain("HTTP 503");
    });
  });

  it("is passed over when it is another photo's, and said when it is in the way", async () => {
    jobs.latest = running("r9", of("other"));
    jobs.r9 = jobs.latest;
    await show();
    expect(shown()).not.toContain("epainting");
    api.startAiRepaint.mockResolvedValueOnce({ ...jobs.r9, alreadyRunning: true });
    await generate();
    expect(shown()).toContain("otherRepainting");
    expect(textOf(generateButton())).toBe("generate");
    expect(editor.onStarted).not.toHaveBeenCalled();
    expect(followed()).toBeNull();

    // Not this panel's to tell the end of; only that it is no longer in the way.
    jobs.r9 = failed("r9", "HTTP 503: overloaded");
    await poll();
    expect(shown()).not.toContain("otherRepainting");
    expect(shown()).not.toContain("HTTP 503");
    await generate();
    expect(followed()).toBe("r1");
  });

  it("does not take a start with it when it ends in the moment that is answered", async () => {
    api.startAiRepaint.mockResolvedValueOnce({ ...running("r9", of("other")), alreadyRunning: true });
    await show();
    await generate();
    let [answer, over] = [null, null];
    api.startAiRepaint.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    api.getAiRepaintStatus.mockReturnValueOnce(new Promise((resolve) => { over = resolve; }));
    await poll();
    await generate();
    await act(async () => {
      answer(running("r1"));
      over(done("r9"));
    });
    expect(textOf(generateButton())).toBe("generating");
    expect(followed()).toBe("r1");
  });

  it("does not take the place of one's own when it is heard of after the start", async () => {
    let latest;
    api.getAiRepaintStatus.mockReturnValueOnce(new Promise((resolve) => { latest = resolve; }));
    await show();
    await generate();
    // Asked for when the panel opened, and over by the time the start was answered.
    await act(async () => latest(running("r0")));
    expect(shown()).not.toContain("photoRepainting");
    jobs.r0 = done("r0");
    jobs.r1 = done("r1");
    await poll();
    expect(editor.onResult.mock.calls).toEqual([[{ jobId: "r1", assetId: "asset r1", path: "/photos/r1.png" }]]);
  });
});

describe("the styles", () => {
  const mine = [{ id: "ink", name: "Ink", prompt: "as in ink" }, { id: "mine", name: "Mine", prompt: "as I like it" }];
  let main; // the file the main process has them in
  beforeEach(() => {
    main = { saved: mine, inUse: false };
    const read = () => { if (main.inUse) throw new Error("EBUSY"); return main.saved; };
    api.getAiStyles.mockImplementation(async () => read());
    api.updateAiStyles.mockImplementation(async (change, builtIn) => (main.saved = applyAiStyleChange(read(), change, builtIn)));
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => { chosen.style = "oil"; });
  const deleteStyle = (at) => act(async () => {
    propsOf(buttons().filter((node) => node.attributes.title === "deleteStyle")[at]).onClick({ stopPropagation: () => {} });
  });
  const type = async (name, prompt) => {
    await act(async () => fields.styleName.onChange(name));
    await act(async () => fields.prompt.onChange(prompt));
  };
  const named = (title) => buttons().find((node) => node.attributes.title === title || textOf(node) === title);
  const sent = () => api.startAiRepaint.mock.lastCall[0].prompt;

  it("are the built-in ones where none are saved yet, which are saved then", async () => {
    main.saved = null;
    await show();
    expect(shown()).toContain("Watercolor");
    expect(main.saved.map(({ id }) => id)).toContain("watercolor");
  });

  it("that can't be read are not written over with the built-in ones, which are only shown", async () => {
    main.inUse = true;
    await show();
    expect(shown()).toContain("Watercolor");
    expect(api.updateAiStyles).not.toHaveBeenCalled();
    await deleteStyle(0);
    expect(shown()).toContain("styleNotSaved");
    expect(main.saved).toBe(mine);
  });

  it("are changed in the list as it is saved, once that can be read again", async () => {
    main.inUse = true;
    await show();
    main.inUse = false;
    await deleteStyle(0); // a built-in one, which is not among the user's
    expect(main.saved).toEqual(mine);
    expect(shown()).toContain("Mine");
    expect(shown()).not.toContain("Watercolor");
    await deleteStyle(0);
    expect(main.saved).toEqual([mine[1]]);
  });

  it("are waited for by Generate, which needs one where no prompt is typed", async () => {
    let answer;
    api.getAiStyles.mockReturnValueOnce(new Promise((resolve, reject) => { answer = reject; }));
    await show();
    expect(generateButton().attributes).toHaveProperty("aria-disabled");
    await act(async () => fields.onetimePrompt.onChange("as at sea"));
    expect(generateButton().attributes).not.toHaveProperty("aria-disabled");
    await act(async () => fields.onetimePrompt.onChange(""));
    await act(async () => answer(new Error("EBUSY")));
    expect(generateButton().attributes).not.toHaveProperty("aria-disabled");
    await generate();
    expect(sent()).toContain("classical oil painting");
  });

  it("are none once all are deleted, and Generate can't be pressed without a prompt", async () => {
    await show();
    await deleteStyle(1);
    await deleteStyle(0);
    expect(main.saved).toEqual([]);
    expect(generateButton().attributes).toHaveProperty("aria-disabled");
  });

  it("are repainted with the first of those shown where the one chosen is not among them", async () => {
    chosen.style = "mine";
    main.inUse = true;
    await show();
    await generate();
    expect(sent()).toContain("classical oil painting");
    jobs.r1 = done("r1");
    await poll();
    main.inUse = false;
    await deleteStyle(0); // not among the user's: nothing of theirs goes, and the one chosen is there again
    await generate();
    expect(sent()).toBe("as I like it");
    await poll();
    await deleteStyle(1);
    await generate();
    expect(sent()).toBe("as in ink");
  });

  it("stay as they were typed while one is saved, which is asked for once", async () => {
    let save;
    await show();
    await press(named("newStyle"));
    await type("Night", "as at night");
    api.updateAiStyles.mockReturnValueOnce(new Promise((resolve, reject) => { save = { resolve, reject }; }));
    await press(named("saveStyle"));
    expect([fields.styleName.readOnly, fields.prompt.readOnly]).toEqual([true, true]);
    await press(named("saveStyle"));
    await press(named("cancel"));
    expect(api.updateAiStyles).toHaveBeenCalledTimes(1);
    expect(fields.styleName.value).toBe("Night");

    await act(async () => save.reject(new Error("EBUSY")));
    expect(shown()).toContain("styleNotSaved");
    expect(fields.styleName).toMatchObject({ value: "Night", readOnly: false });
    await type("Nights", "as at night");
    await press(named("saveStyle"));
    expect(named("saveStyle")).toBeUndefined();
    expect(shown()).not.toContain("styleNotSaved");
    expect(main.saved.slice(2)).toEqual([{ id: expect.any(String), name: "Nights", prompt: "as at night" }]);
  });
});

describe("the versions", () => {
  const original = { sid: "s1", via: null, number: 1, inUse: false, path: "/photos/shot.arw", assetId: "shot", state: "ready", canUse: true };
  const repainted = { sid: "s2", via: "repaint", number: 1, inUse: true, path: "/photos/r1.png", previewPath: "/previews/r1.jpg", assetId: "r1", at: "2026-12-23T08:00:00.000Z", state: "ready", canUse: true };
  const row = (name) => versionButtons().find((node) => textOf(node).startsWith(name));

  it("are not listed while there is only the original", async () => {
    await show({ versions: [original] });
    expect(versionButtons()).toHaveLength(0);
  });

  it("have a cell, after the original, for the repaint that runs", async () => {
    const strip = () => all(container).filter((node) => ["repaint-version", "repaint-making"].includes(node.attributes["data-testid"])).map(textOf);
    await show({ versions: [{ ...original, inUse: true }] });
    await generate();
    expect(strip()).toEqual(["Original", "generating"]);
    await show({ versions: [original, repainted] });
    expect(strip()).toEqual(["Original", "generating", "Repaint 1"]);
    jobs.r1 = done("r1");
    await poll();
    expect(strip()).toEqual(["Original", "Repaint 1"]);
  });

  it("puts the original, one of the edit or one only the library has in use by a press", async () => {
    api.listRepaintHistory.mockResolvedValue([{ asset_id: "r0", job_id: "j0", output_path: "/photos/older.png", finished_at: "2026-12-22 08:00:00" }]);
    await show({ versions: [original, repainted] });
    expect(versionButtons().map((node) => [textOf(node), propsOf(node)["aria-pressed"]])).toEqual([
      ["Original", false], ["Repaint 1", true], ["Repaint of 2026-12-22T08:00:00.000Z", false],
    ]);
    await press(row("Original"));
    await press(row("Repaint of 2026-12-22"));
    expect(editor.onUse.mock.calls).toEqual([[{ sid: "s1" }], [{ jobId: "j0", assetId: "r0", path: "/photos/older.png", at: "2026-12-22T08:00:00.000Z" }]]);
  });

  it("calls one only the library has by when it was made, in full and with its file by the row's title; one of the edit by its number, also there", async () => {
    api.listRepaintHistory.mockResolvedValue([
      { asset_id: "r1", output_path: "/photos/r1.png", finished_at: "2026-12-23 08:00:00" },
      { asset_id: "r0", output_path: "/photos/older.png", finished_at: "2026-12-22 08:00:00" },
      { asset_id: "r", output_path: "/photos/oldest.png" },
    ]);
    await show({ versions: [{ ...original, inUse: true }, { ...repainted, inUse: false }] });
    const titles = () => versionButtons().slice(1).map((node) => [textOf(node), node.attributes.title]);
    const at = new Date("2026-12-22T08:00:00.000Z");
    expect(titles()).toEqual([
      ["Repaint 1", "Repaint 1\nuseVersion"], ["Repaint of 2026-12-22T08:00:00.000Z", `${at.toLocaleString("en")}\nolder.png`], ["oldest.png", "oldest.png"],
    ]);
    language.language = "zh-CN";
    await show({ versions: [{ ...original, inUse: true }] });
    expect(titles()[1][1]).toBe(`${at.toLocaleString("zh-CN")}\nolder.png`);
  });

  it("has one of the library's that could not be read as missing", async () => {
    api.listRepaintHistory.mockResolvedValue([{ asset_id: "r0", output_path: "/photos/older.png" }]);
    await show({ versions: [{ ...original, inUse: true }], unreadable: ["r0"] });
    const [, gone] = versionButtons();
    expect([textOf(gone), gone.attributes["aria-label"], gone.attributes.title]).toEqual(["image.versions.state.missing", "older.png, image.versions.state.missing", "older.png"]);
    await press(gone);
    expect(editor.onUse).not.toHaveBeenCalled();
  });

  it("keeps a repaint's row, and the keys' focus on it, as it becomes one of the edit", async () => {
    api.listRepaintHistory.mockResolvedValue([{ asset_id: "r1", job_id: "j1", output_path: "/photos/r1.png" }]);
    await show({ versions: [{ ...original, inUse: true }] });
    const pressed = row("r1.png");
    await press(pressed);
    await show({ versions: [original, repainted] });
    expect(row("Repaint 1")).toBe(pressed);
  });

  const ofLibrary = { asset_id: "r1", output_path: "/photos/r1.png" };

  it("says what the one in use was made with, and nothing of the original", async () => {
    api.listRepaintHistory.mockResolvedValue([{ ...ofLibrary, prompt: "make it dusk", provider: "openai", model: "m1", temperature: 0 }]);
    await show({ versions: [{ ...original, inUse: true, size: { w: 60, h: 40 } }, { ...repainted, inUse: false }] });
    expect(buttons().filter((node) => node.attributes.title === "versionDetails")).toEqual([]);
    expect(shown()).toContain("Original · 60 × 40");
    await show({ versions: [original, repainted] });
    const details = buttons().filter((node) => node.attributes.title === "versionDetails");
    expect(details).toHaveLength(1);
    expect(shown()).not.toContain("make it dusk");
    await press(details[0]);
    for (const said of ["promptColon make it dusk", "fileColon r1.png", "providerColon openai / m1", "temperatureColon 0"]) expect(shown()).toContain(said);
    expect(shown()).not.toContain("resolutionColon");
  });

  it("says when, in the app's language", async () => {
    api.listRepaintHistory.mockResolvedValue([ofLibrary]);
    await show({ versions: [original, repainted] });
    await press(buttons().find((node) => node.attributes.title === "versionDetails"));
    for (language.language of ["zh-CN", "en"]) {
      await show({ versions: [original, repainted] });
      expect(shown()).toContain(`createdColon ${new Date("2026-12-23T08:00:00.000Z").toLocaleString(language.language)}`);
    }
  });

  it("says one is on its way until it is in use", async () => {
    let settle;
    editor.onUse.mockReturnValueOnce(new Promise((resolve) => { settle = resolve; }));
    await show({ versions: [original, repainted] });
    await press(row("Original"));
    expect(versionButtons().map(textOf)).toEqual(["image.versions.state.preparing", "Repaint 1"]);
    await act(async () => settle(true));
    expect(versionButtons().map(textOf)).toEqual(["Original", "Repaint 1"]);
  });

  it("keeps the one in use when it is pressed while another is on its way", async () => {
    editor.onUse.mockReturnValueOnce(new Promise(() => {}));
    await show({ versions: [original, repainted] });
    await press(row("Original"));
    await press(row("Repaint 1"));
    expect(editor.onUse.mock.calls).toEqual([[{ sid: "s1" }], [{ sid: "s2" }]]);
    expect(versionButtons().map(textOf)).toEqual(["Original", "Repaint 1"]);
  });

  it("says why one can't be used, and lets a changed one be", async () => {
    const [gone, changed] = [{ ...repainted, inUse: false, state: "missing", canUse: false }, { ...repainted, sid: "s3", number: 2, assetId: "r2", inUse: false, state: "changed" }];
    await show({ versions: [{ ...original, inUse: true }, gone, changed] });
    const cells = Object.fromEntries(versionButtons().map((node) => [node.attributes["aria-label"], node]));
    const [missing, other] = ["Repaint 1, image.versions.state.missing", "Repaint 2, image.versions.state.changed"].map((name) => cells[name]);
    expect(missing.attributes).toHaveProperty("aria-disabled");
    await press(missing);
    expect(editor.onUse).not.toHaveBeenCalled();
    await press(other);
    expect(editor.onUse.mock.calls).toEqual([[{ sid: "s3" }]]);
  });

  it("compares the one in use with the original, by buttons that are always there", async () => {
    const onCompareChange = vi.fn();
    const gone = { ...repainted, sid: "s3", number: 2, assetId: "r2", path: "/photos/r2.png", inUse: false, state: "missing", canUse: false };
    await show({ versions: [original, gone, repainted], onCompareChange });
    const compares = () => buttons().filter((node) => ["compareSide", "compareTopBottom", "exitCompare"].includes(node.attributes.title));
    // Each says which version it is of to who can't see the cells; the pointer's words are short.
    expect(compares().map((node) => node.attributes["aria-label"])).toEqual(["compareSideOf Repaint 1", "compareTopBottomOf Repaint 1"]);
    const [side, stack] = compares();
    await press(side);
    await press(stack);
    expect(onCompareChange.mock.calls).toEqual(["side", "stack"].map((layout) => [{ afterPath: "/photos/r1.png", afterPreview: "/previews/r1.jpg", layout, name: "Repaint 1" }]));

    await show({ versions: [original, gone, repainted], onCompareChange, compareState: { afterPath: "/photos/r1.png", layout: "side" } });
    const lit = compares().find((node) => node.attributes.title === "exitCompare");
    expect(lit.attributes["aria-label"]).toBe("exitCompare");
    await press(lit);
    expect(onCompareChange).toHaveBeenLastCalledWith(null);

    // What may be there again can't be pressed until then. The original's file is needed for it
    // too: an edit on a repaint is opened without.
    onCompareChange.mockClear();
    const away = { state: "offline", canUse: false };
    for (const versions of [[original, { ...repainted, ...away }], [{ ...original, ...away }, repainted]]) {
      await show({ versions, onCompareChange });
      expect(compares()).toHaveLength(2);
      for (const button of compares()) {
        expect(button.attributes).toHaveProperty("aria-disabled");
        await press(button);
      }
    }
    expect(onCompareChange).not.toHaveBeenCalled();
  });
});
