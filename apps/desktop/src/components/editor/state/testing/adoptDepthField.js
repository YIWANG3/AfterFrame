// A test's own depth field on the photo (the test api's loadTestDepth).

import { decodeField } from "../useSceneDepth";
import { depthFieldOf, depthLastKey } from "../sceneDepthModel";

/** The field out of a file (a path or a data URL) as the photo's, as if it had been worked
 *  out. `adopting`: useSceneDepth's. */
export async function adoptDepthField({ store, latest, setDismissed }, fieldPath) {
  const about = latest.current;
  const since = store.generation;
  const adopted = depthFieldOf(await decodeField(fieldPath));
  if (about.keyNow) store.put(about.keyNow, adopted, since);
  store.put(depthLastKey(about.visit, about.sid), adopted, since);
  setDismissed(null);
}
