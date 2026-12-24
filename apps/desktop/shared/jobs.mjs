// What the dock, the activity center and the MCP tools know of the sidecar's jobs.

/** The jobs nothing stops: they wait for the picture their provider was asked for, and
 *  never look whether they were cancelled or paused. */
export const UNSTOPPABLE_JOBS = new Set(["ai_repaint", "text_image"]);
