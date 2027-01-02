// Keeps where the user is, for the next start to open on (lastPlace.js): each
// place as it is opened, so a crash or a power cut costs nothing.
import { useEffect } from "react";
import { keepPlace, placeOf } from "./lastPlace";

export default function useLastPlace({ workspace, viewMode, managerTab, personGroup }) {
  const { scope, placeCatalog, returning } = workspace;
  const place = placeOf({ viewMode, managerTab, scope, personGroup });
  // As text: the effect runs when the place is another, not at every render.
  const kept = place === undefined ? null : JSON.stringify(place);
  useEffect(() => {
    if (placeCatalog && kept && !returning) keepPlace(placeCatalog, JSON.parse(kept));
  }, [placeCatalog, kept, returning]);
}
