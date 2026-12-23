// What is in a group that is seen through is drawn on a canvas of the group's first, each
// thing as it is by itself, and that is drawn once, as opaque as the group is: where two
// things in it overlap, the lower one does not show through the upper. The save (executors/
// canvas2d.js) and the stage (layerCompositor.js) both draw what is on the photo by this;
// what a group's canvas is, is theirs to say. An opaque group is only what is in it, and is
// never asked about (renderPlan.js).

/**
 * Draws `items` in their order, each on the target or on the canvas of the innermost group
 * it is in.
 * @param {CanvasRenderingContext2D} target
 * @param {object[]} items  each with `within`, the see-through groups it is in, the outermost
 *   first ([{ id, opacity }]; none where it is in none), as drawablesOf gives them: what is
 *   in one group is together
 * @param {object} groups
 *   open(group, target): the context what is in it is drawn on
 *   close(group, ctx, target): draws that on the target (another group's context where it is
 *     in one), once all in it is drawn, and lets go of it
 *   discard(group, ctx): lets go of it undrawn, where something was thrown meanwhile
 * @param {(item: object, ctx: CanvasRenderingContext2D) => void} drawOne
 */
export function drawInGroups(target, items, { open, close, discard }, drawOne) {
  const opened = []; // [{ group, ctx }], the outermost first
  const onto = (depth) => (depth ? opened[depth - 1].ctx : target);
  const closeTo = (depth) => {
    while (opened.length > depth) {
      const { group, ctx } = opened.at(-1);
      close(group, ctx, onto(opened.length - 1));
      opened.pop();
    }
  };
  try {
    for (const item of items) {
      const within = item.within ?? [];
      let shared = 0;
      while (shared < opened.length && opened[shared].group.id === within[shared]?.id) shared += 1;
      closeTo(shared);
      for (const group of within.slice(shared)) opened.push({ group, ctx: open(group, onto(opened.length)) });
      drawOne(item, onto(opened.length));
    }
    closeTo(0);
  } catch (error) {
    for (const { group, ctx } of opened) discard(group, ctx);
    throw error;
  }
}
