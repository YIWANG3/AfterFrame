// The depth field of the photo in the editor: found again when the photo is
// opened, worked out when the user asks, and kept under what it was worked out
// from (sceneDepthModel), so that a slow answer about one photo is never shown
// on the next (review F24). All of it is in memory and goes when the editor
// closes; the main process has the maps on disk.

import api from "../../../api";
import { useEffect, useMemo, useRef, useState } from "react";
import { localFileUrl } from "../../../utils/format";
import { createDerivedStore } from "../derived/derivedStore";
import { IN_MEMORY } from "../render/canvasHelpers";
import { depthFieldOf, depthLastKey, depthStatus, depthStoreKey, isAnswerFor, pickDepthField } from "./sceneDepthModel";

// The bundled model's field is 0.8 MB, and counted twice: as its picture's and
// as the last of its photo.
const KEPT = { maxEntries: 64, maxBytes: 64 * 1024 ** 2, bytesOf: (field) => field.fw * field.fh * 4 };

// The model of a main process that does not say which it is (the demo's).
const UNNAMED_MODEL = "unnamed";

// How many times a photo was opened, see `visit`.
let visits = 0;

// The question whether a picture's depth is there already: one of each for every
// stay, so the store's entry also says that it was on screen in it.
const lookupKey = (visit, renditionKey) => `depth-lookup|${visit}|${renditionKey}`;

/** Is there a depth engine here (not on the web, nor on Windows for now)? */
export function depthAvailable() {
  return api.has("computeDepth") && api.can("depth");
}

async function decodeField(fieldPath) {
  const img = new Image();
  img.crossOrigin = "anonymous";
  await new Promise((resolve, reject) => {
    img.onload = resolve;
    img.onerror = () => reject(new Error("Failed to load depth field"));
    img.src = localFileUrl(fieldPath);
  });
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  canvas.getContext("2d", IN_MEMORY).drawImage(img, 0, 0);
  return canvas;
}

/**
 * @param o.itemKey    the photo; `sourcePath` is the picture of it on screen (of
 *   a RAW its preview, or the neutral render the LUT tool puts in its place)
 * @param o.rendition  what useRendition says of that picture, null until it does
 * @param o.photoChangedLabel  the error about a picture that is another file now
 */
export function useSceneDepth({ open, itemKey, sourcePath, rendition, photoChangedLabel }) {
  const [store] = useState(() => createDerivedStore(KEPT));
  const [, setChanges] = useState(0);
  useEffect(() => store.subscribe(() => setChanges((n) => n + 1)), [store]);

  // The model in use, by the main process's word: each of its answers says, and
  // the one to the latest question counts.
  const [modelKey, setModelKey] = useState(null);
  const questions = useRef({ asked: 0, heard: 0 });
  async function askMain(request) {
    questions.current.asked += 1;
    const nth = questions.current.asked;
    const answer = await api.computeDepth(request);
    if (answer?.modelKey && nth > questions.current.heard) {
      questions.current.heard = nth;
      setModelKey(answer.modelKey);
    }
    return answer;
  }

  // Of the photo as it is open now: { itemKey } of one whose field the user
  // cleared, { itemKey, text } of an error that is no field's.
  const [dismissed, setDismissed] = useState(null);
  const [message, setMessage] = useState(null);
  useEffect(() => () => {
    setDismissed(null);
    setMessage(null);
  }, [open, itemKey]);

  useEffect(() => {
    if (!open) return undefined;
    return () => store.clear();
  }, [open, store]);

  // One stay on a photo, until another or none is open: by the time it is back its
  // file may have been replaced, or the model.
  const visit = useMemo(() => (open && itemKey != null ? (visits += 1) : null), [open, itemKey]);

  const renditionKey = rendition?.renditionKey ?? null;
  const keyNow = renditionKey && depthStoreKey({ renditionKey, modelKey: modelKey ?? UNNAMED_MODEL });
  const field = pickDepthField({
    get: store.get,
    visit,
    renditionKey,
    modelKey: modelKey ?? UNNAMED_MODEL,
    s1: rendition?.s1 ?? null,
    dismissed: !!dismissed && dismissed.itemKey === itemKey,
  });
  const status = depthStatus(store.get(keyNow));

  // What is on screen. An answer is about what was there when it was asked for,
  // read then: the model's dialog may have been open since the render whose
  // compute() it calls.
  const latest = useRef(null);
  latest.current = { open, itemKey, visit, sourcePath, rendition, modelKey, keyNow, dismissed };

  // A picture whose depth was worked out before has it at once: the main
  // process's cache is asked, nothing is inferred. So is it about the picture
  // the LUT tool puts in place of a RAW's preview (review F25).
  useEffect(() => {
    if (!open || !renditionKey || !depthAvailable()) return;
    const since = store.generation;
    store.ensure(lookupKey(visit, renditionKey), async () => {
      const answer = await askMain({ sourcePath, checkOnly: true });
      if (!isAnswerFor(answer, renditionKey)) return answer;
      const key = depthStoreKey({ renditionKey, modelKey: answer?.modelKey ?? UNNAMED_MODEL });
      const missing = () => store.get(key).status === "missing"; // nor being worked out
      if (answer?.outputPath && missing()) {
        const found = depthFieldOf(await decodeField(answer.outputPath), answer);
        if (missing()) store.put(key, found, since);
      }
      // Of an earlier visit it is there already.
      const shown = store.get(key).value;
      if (shown) store.put(depthLastKey(visit), shown, since);
      return answer;
    }, { force: true }).catch(() => {}); // it has none, then
  }, [open, visit, sourcePath, renditionKey, store]);

  // Works out the field of the picture on screen, by the model in use now.
  // `force`: again, where there is one.
  async function compute({ force = false } = {}) {
    const about = latest.current;
    setMessage(null);
    if (!about.open || !about.rendition) return;
    if (!depthAvailable()) {
      setMessage({ itemKey: about.itemKey, text: "Depth API unavailable." });
      return;
    }
    const since = store.generation;
    const picture = about.rendition.renditionKey;
    // Which model that is: another may just have been picked, or put where the
    // custom one was.
    const asked = await askMain({ sourcePath: about.sourcePath, checkOnly: true }).catch(() => null);
    if (since !== store.generation) return; // closed meanwhile
    const model = asked?.modelKey ?? latest.current.modelKey ?? UNNAMED_MODEL;
    const key = depthStoreKey({ renditionKey: picture, modelKey: model });
    try {
      const made = await store.ensure(key, async () => {
        if (!isAnswerFor(asked, picture)) throw new Error(photoChangedLabel);
        const answer = await askMain({ sourcePath: about.sourcePath, force });
        if (!answer?.outputPath) throw new Error("Empty result");
        if (!isAnswerFor(answer, picture)) throw new Error(photoChangedLabel);
        return depthFieldOf(await decodeField(answer.outputPath), answer);
      }, { force });
      if (since !== store.generation) return;
      if (made.modelKey && made.modelKey !== model) {
        // The model was swapped between the two questions: it is that one's.
        store.evict((stored) => stored === key);
        store.put(depthStoreKey({ renditionKey: picture, modelKey: made.modelKey }), made);
      }
      // It is what the stay it was asked for in shows from here on. Or the next one,
      // whose lookup came too soon: of a picture that was on screen in that one too,
      // by the model in use. Another can be of a file that was replaced since.
      const { visit: here, modelKey: inUse } = latest.current;
      const hadIt = store.get(lookupKey(here, picture)).status !== "missing";
      if (here === about.visit || (hadIt && made.modelKey === inUse)) store.put(depthLastKey(here), made);
      // Unless it was cleared while it was worked out.
      setDismissed((now) => (now === about.dismissed ? null : now));
    } catch {
      // The store has the error, under the key it is about (depthStatus).
    }
  }

  // A field out of a file, as if it had been worked out (the test backdoor).
  async function adoptField(fieldPath) {
    const about = latest.current;
    const since = store.generation;
    const adopted = depthFieldOf(await decodeField(fieldPath));
    if (about.keyNow) store.put(about.keyNow, adopted, since);
    store.put(depthLastKey(about.visit), adopted, since);
    setDismissed(null);
  }

  function setError(text) {
    setMessage(text ? { itemKey: latest.current.itemKey, text } : null);
  }

  // The photo has no field any more, until one is made again.
  function clear() {
    setDismissed({ itemKey: latest.current.itemKey });
  }

  function clearAll() {
    clear();
    setMessage(null);
    const { keyNow: shown } = latest.current;
    store.evict((key, entry) => key === shown && entry.status === "error");
  }

  // Not part of the edit, nor undone; both stay from one photo to the next.
  const [feather, setFeather] = useState(0.08);
  const [mapVisible, setMapVisible] = useState(false);

  return {
    field,
    generating: status.generating,
    error: (message?.itemKey === itemKey && message?.text) || status.error,
    modelKey,
    feather, setFeather,
    mapVisible, setMapVisible,
    compute,
    clear,
    clearAll,
    adoptField,
    setError,
  };
}
