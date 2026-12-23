// Waiting for something nothing tells of: a hand to leave a slider, a render to have been.

const POLL_MS = 50;

/** Until `test()` is true: looked at now, and every so often from then on. */
export async function until(test) {
  while (!test()) await new Promise((resolve) => { setTimeout(resolve, POLL_MS); });
}
