// The LUTs the app ships with, in the order the panel shows them: one .cube each beside this
// file, by its slug, packed with Brotli to under a fifth of the size in all. Made by
// scripts/make-built-in-luts.mjs.
//
// A saved edit names its LUT by `builtin:<slug>`, the same on every computer and in every later
// version. So a slug and its file are for good: a look that changes gets a slug and a file of
// its own, and the old one stays, or an edit saved with it would come out another picture
// (electron/builtInLuts.test.js holds the files to what they shipped as).
const GROUPS = {
  natural: ["Clear Air", "Soft Portrait"],
  cinematic: ["Teal Orange", "Violet Dusk", "Silver"],
  film: ["Warm Print", "Rich Negative", "Vivid Slide", "Honey", "Tungsten Night", "Cinema Print", "Old Album"],
  mono: ["Mono", "Bold Mono"],
};

export const slugOf = (name) => name.toLowerCase().replace(/ /g, "-");

// `name` is what an edit is saved with; the panel says it in the app's language (builtIn.names
// of the feature's strings).
export const BUILT_IN_LUTS = Object.entries(GROUPS).flatMap(([group, names]) => names.map((name) => {
  const slug = slugOf(name);
  return { id: `builtin:${slug}`, slug, name, group };
}));
export const BUILT_IN_SIZE = 33;
