import { beforeEach, expect, it, vi } from "vitest";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../testing/effectHost")).hooks }));

import { effectHost } from "../../../testing/effectHost";
import { createEditHistory } from "../doc/editHistory";
import { sourceRowsOf, takeSource } from "../doc/photoSources";
import { BASE_STATE } from "../doc/testing/v1Edit";
import { useRepaintResults } from "./useRepaintResults";

const STAY = {};
let editRef;
let open; // which opening there is
let hook;
let onStarted;
let onSaved;
let toasts;

// usePhotoSources's two ways to another picture, of a picture that is there at once.
function comes({ path, assetId, at, make }) {
  const { doc } = editRef.current;
  const next = make(doc, { sid: `s${sourceRowsOf(doc).length + 1}`, source: { assetId, path, s1Aspect: 1.5 }, at });
  if (next === doc) return "offered";
  editRef.current = { doc: next };
  return "taken";
}
const photoSources = { take: vi.fn(async (given) => comes(given)), use: vi.fn(async (which) => comes(which) === "taken") };

beforeEach(() => {
  let zoom = { zoom: 1 };
  const edits = createEditHistory({ get: () => zoom, set: (next) => { zoom = next; } }, { env: () => null });
  edits.setPhoto({ s1: { w: 3000, h: 2000 }, source: { assetId: "photo", path: "/photo.jpg" } });
  edits.record(BASE_STATE, zoom);
  editRef = { current: { doc: edits.live.doc } };
  open = STAY;
  toasts = [];
  onStarted = vi.fn();
  onSaved = vi.fn();
  vi.clearAllMocks();
  hook = effectHost(useRepaintResults, {
    photoSources, editRef, original: { stay: STAY, isOpen: (stay) => stay === open },
    onStarted, onSaved, pushToast: (toast) => toasts.push(toast), t: (key) => key,
  }).result;
});

const asked = (name) => hook.repaintStarted({ jobId: `job of ${name}` });
const answered = (name) => hook.takeRepaint({ jobId: `job of ${name}`, assetId: name, path: `/${name}.png` });
const flattened = () => {
  editRef.current = { doc: takeSource(editRef.current.doc, { sid: `flat ${sourceRowsOf(editRef.current.doc).length}`, source: { assetId: null, path: "/flat.jpg", s1Aspect: 1.5 }, via: "flatten", at: "2026-12-23T10:00:00.000Z" }) };
};
const inUse = () => sourceRowsOf(editRef.current.doc).find((row) => row.inUse).path;

it("is what the photo is drawn from once it is done, by the job that made it", async () => {
  asked("dusk");
  expect(onStarted.mock.calls).toEqual([[{ jobId: "job of dusk" }]]);
  await answered("dusk");
  expect(onSaved.mock.calls).toEqual([["/dusk.png"]]);
  expect(inUse()).toBe("/dusk.png");
  expect(sourceRowsOf(editRef.current.doc)[1]).toMatchObject({ via: "repaint", job: "job of dusk", assetId: "dusk" });
  expect(toasts).toEqual([]);
});

it("of a photo that was made into a new file since is offered, and changes nothing until it is used", async () => {
  asked("dusk");
  flattened();
  const { doc } = editRef.current;
  await answered("dusk");
  expect(editRef.current.doc).toBe(doc);
  expect(onSaved.mock.calls).toEqual([["/dusk.png"]]); // the library has it all the same
  const [{ title, actions: [use] }] = toasts;
  expect([title, use.label, toasts.length]).toEqual(["overlay.version.repaintReady", "overlay.version.useRepaint", 1]);
  use.onClick();
  expect(inUse()).toBe("/dusk.png");
  expect(sourceRowsOf(editRef.current.doc).find((row) => row.inUse)).toMatchObject({ via: "repaint", job: "job of dusk" });
});

it("asked for on the new file is used, and so is one that is done before there is one", async () => {
  flattened();
  asked("dusk");
  await answered("dusk");
  expect(inUse()).toBe("/dusk.png");
  asked("noon");
  await answered("noon");
  flattened();
  expect([inUse(), toasts]).toEqual(["/flat.jpg", []]);
});

it("goes by the photo there is once its picture is read, not as it was done", async () => {
  asked("dusk");
  const isRead = Promise.withResolvers();
  photoSources.take.mockImplementationOnce((given) => isRead.promise.then(() => comes(given)));
  const answer = answered("dusk");
  flattened();
  isRead.resolve();
  await answer;
  expect([inUse(), toasts.length]).toEqual(["/flat.jpg", 1]);
});

it("goes by when each was asked for, of two that are done in the other order", async () => {
  asked("dusk");
  flattened();
  asked("noon");
  await answered("noon");
  expect(inUse()).toBe("/noon.png");
  await answered("dusk");
  expect([inUse(), toasts.length]).toEqual(["/noon.png", 1]);
});

it("offered is not put on the photo that is open by then", async () => {
  asked("dusk");
  flattened();
  await answered("dusk");
  open = {};
  toasts[0].actions[0].onClick();
  expect([photoSources.use.mock.calls, inUse()]).toEqual([[], "/flat.jpg"]);
});

it("in the list is one of the edit's by its name, or one of the library's with the job that made it", async () => {
  flattened();
  await hook.pickVersion({ jobId: "job of old", assetId: "old", path: "/old.png", at: "2026-12-01T10:00:00.000Z" });
  expect(sourceRowsOf(editRef.current.doc).find((row) => row.inUse)).toMatchObject({ path: "/old.png", via: "repaint", job: "job of old", at: "2026-12-01T10:00:00.000Z" });
  photoSources.use.mockResolvedValueOnce(true);
  await hook.pickVersion({ sid: "s1" });
  expect(photoSources.use.mock.lastCall).toEqual(["s1"]);
});
