// Changes that may each have to wait, made in the order they were asked for.

import { useLayoutEffect, useState } from "react";

// Those asked for on one `owner` are dropped with it. In a layout effect: what they
// wait for may be let go of in one.
export function useTurns(owner) {
  const [turns] = useState(createTurns);
  useLayoutEffect(() => () => turns.drop(), [turns, owner]);
  return turns;
}

export function createTurns() {
  let round = 0;
  let last = Promise.resolve();
  let count = 0; // of those that have not come to their end
  return {
    // Runs `task` once all that were asked for before are through, and gives what it
    // gives; undefined if it was dropped by then. The task gets dropped(), to ask
    // after each of its own waits. It must not take a turn itself: it would wait for
    // its own end.
    async take(task) {
      const mine = round;
      const before = last;
      count += 1;
      let through;
      last = new Promise((resolve) => { through = resolve; });
      await before;
      try {
        return mine === round ? await task(() => mine !== round) : undefined;
      } finally {
        if (mine === round) count -= 1;
        through();
      }
    },
    // What was asked for so far and has not come to its end is not wanted any more;
    // nothing waits for it.
    drop() {
      round += 1;
      last = Promise.resolve();
      count = 0;
    },
    /** Whether one is asked for that has not come to its end. */
    isOn: () => count > 0,
  };
}
