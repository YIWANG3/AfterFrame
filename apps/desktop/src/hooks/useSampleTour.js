// The quick tour of the sample library: which step it is on, and what the user
// does that moves it on. It lasts only for this visit (App.jsx begins it once
// setup has opened the sample library, SampleCatalogBanner begins it again).
import { useEffect, useEffectEvent, useRef, useState } from "react";

export const TOUR_STEPS = ["view", "rate", "edit", "search", "collect", "own"];

const photosIn = (folders) => folders.reduce((sum, folder) => sum + (folder.item_count || 0), 0);

export default function useSampleTour({ isSample, inGallery, hasPhotos, lightboxOpen, editorOpen, query, collections, selected, select, focusSearch }) {
  const [step, setStep] = useState(null);
  const folders = (collections || []).filter((item) => item.kind === "manual");
  const count = folders.length;
  const filed = photosIn(folders);
  const atStart = useRef({ count: 0, filed: 0 });
  const [made, setMade] = useState(false);

  // What there was when the collection step began.
  useEffect(() => {
    if (step !== "collect") return;
    atStart.current = { count, filed };
    setMade(false);
    // Only as the step begins: what comes after is compared with it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  useEffect(() => {
    if (!step) return;
    if (!isSample) setStep(null);
    else if (step === "view" && lightboxOpen) setStep("rate");
    else if (step === "edit" && editorOpen) setStep("search");
    else if (step === "collect") {
      if (filed > atStart.current.filed) setStep("own");
      else if (count > atStart.current.count) setMade(true);
    }
  }, [step, isSample, lightboxOpen, editorOpen, count, filed]);

  // It waits for the sample's photos. Once begun it stays, also when a search
  // finds nothing or a new collection is opened.
  const [begun, setBegun] = useState(false);
  useEffect(() => {
    if (!step) setBegun(false);
    else if (hasPhotos) setBegun(true);
  }, [step, hasPhotos]);
  const shown = !!step && isSample && inGallery && (hasPhotos || begun);

  // The stars, the 5 key and the E key are about the selected photo. Come to
  // the stars by Next, there may be none: the first one. The edit is tried on
  // another, the one after, once the lightbox is out of the way. What the
  // search tip says to type goes into the search box: in the gallery its
  // letters are shortcuts.
  const ready = useRef(false);
  const prepare = useEffectEvent(() => {
    if (ready.current || (step !== "search" && !hasPhotos)) return;
    ready.current = true;
    if (step === "search") focusSearch();
    else if (step === "edit" || (step === "rate" && !selected)) select(step === "edit");
  });
  useEffect(() => { ready.current = false; }, [step]);
  useEffect(() => {
    if (shown && !lightboxOpen && !editorOpen) prepare();
  }, [step, shown, hasPhotos, lightboxOpen, editorOpen]);

  return {
    step,
    setStep,
    // The tips are on screen.
    shown,
    // The user is in the middle of what the tip says and needs to see the rest
    // of the window too: the photos a search found, those to drag into the new
    // collection.
    underway: (step === "search" && !!query.trim()) || (step === "collect" && made),
    // A rating was written. A sample may already have five stars, so one that
    // leaves their number as it was counts too.
    rated: () => setStep((current) => (current === "rate" ? "edit" : current)),
  };
}
