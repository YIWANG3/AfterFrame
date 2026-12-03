// The try page's sample library: web-photos/ (scripts/web-photos.mjs), in the
// manifest's order, oldest first, with the author's stars and the tags a
// desktop AI annotation pass would have given each photo.

import VOCABULARY from "@sidecar-data/tag_vocabulary.json";
import manifest from "../../web-photos/manifest.json";
import { getInitialLocale } from "../api/browser/settings";

const photos = import.meta.glob("../../web-photos/*.jpg", { query: "?url", import: "default", eager: true });
const thumbs = import.meta.glob("../../web-photos/previews/*.jpg", { query: "?url", import: "default", eager: true });

// Concepts of the built-in vocabulary, by their English name.
export const TAGS = {
  "_E5A1630": ["street", "architecture", "city", "daytime", "sunny"],
  "IMG_0127": ["city", "architecture", "aerial", "pattern", "daytime"],
  "IMG_0695-3": ["cityscape", "blue hour", "night lights", "city"],
  "IMG_8747": ["beach", "coast", "golden hour", "landscape", "warm tones"],
  "_MG_8944": ["mountain", "sunset", "silhouette", "tree", "bridge"],
  "_MG_9105": ["cityscape", "dusk", "mountain", "night lights"],
  "_MG_0080": ["boat", "harbor", "reflection", "water"],
  "_MG_5295": ["low angle", "vintage", "people", "sky", "playful"],
  "_MG_3305": ["architecture", "indoor", "crowd", "symmetry", "station"],
  "IMG_9071": ["coast", "ocean", "clouds", "field", "landscape"],
  "IMG_9209-2": ["beach", "coast", "ocean", "golden hour", "landscape"],
  "_MG_8019": ["architecture", "field", "clouds", "minimal"],
  "_MG_8115": ["coast", "ocean", "golden hour", "mist", "backlight"],
  "0Y1A1776": ["autumn", "forest", "tree", "yellow", "landscape"],
  "B0002668": ["beach", "ocean", "mist", "minimal", "people"],
  "B0002675": ["coast", "ocean", "mist", "golden hour", "architecture"],
  "0Y1A8721-2": ["beach", "dusk", "reflection", "leading lines", "purple"],
  "0Y1A8734": ["beach", "dusk", "symmetry", "leading lines", "long exposure"],
  "B0005678": ["beach", "golden hour", "couple", "clouds"],
  "B0005744": ["coast", "ocean", "golden hour", "clouds", "architecture"],
  "B0014039": ["fog", "long exposure", "dusk", "night lights", "blue"],
  "_MG_0835": ["fog", "long exposure", "dusk", "night lights", "forest"],
  "DJI_20250428181145_0315_D": ["fog", "aerial", "drone", "green", "landscape"],
  "DJI_20250505174134_0541_D": ["fog", "aerial", "drone", "cityscape", "golden hour"],
  "B0015791": ["cityscape", "sunset", "panorama", "skyline", "warm tones"],
  "B0015796": ["cityscape", "sunset", "panorama", "warm tones"],
  "B0016421": ["street", "architecture", "golden hour", "backlight", "city"],
  "B0016706": ["park", "people", "panorama", "green", "sunny"],
  "B0016731": ["park", "tree", "panorama", "symmetry", "green"],
  "B0017458-2": ["night", "architecture", "museum", "symmetry", "low key"],
  "0Y1A9167": ["mountain", "snow", "landscape", "clear sky", "dramatic"],
  "_MG_1298": ["fog", "dusk", "forest", "night lights", "blue"],
  "0Y1A2841": ["night", "street", "neon light", "car", "city"],
  "B0021899": ["night", "skyline", "long exposure", "light trails", "reflection"],
  "_MG_1385": ["forest", "fog", "hiking", "green", "tilt shift"],
  "B0022776-2": ["dusk", "tree", "light trails", "long exposure", "purple"],
  "B0024791": ["beach", "tree", "golden hour", "people", "warm tones"],
  "_MG_3665": ["cityscape", "night", "night lights", "clouds", "leading lines"],
  "0Y1A2801": ["city", "architecture", "aerial", "daytime", "pattern"],
  "B0028034-2": ["architecture", "bridge", "clear sky", "red", "sunny"],
  "0Y1A8789": ["animal", "field", "telephoto", "coast"],
  "0Y1A9024-Edit": ["animal", "mist", "blue hour", "telephoto", "field"],
  "DJI_20260315103124_0939_D": ["coast", "ocean", "aerial", "drone", "sunset"],
  "B0031600": ["rainbow", "clouds", "ocean", "beach", "dramatic"],
  "_E5A0448": ["coast", "ocean", "mountain", "sunny", "blue"],
  "B0032565": ["indoor", "architecture", "airplane", "people", "red"],
  "_MG_9646": ["skyline", "cityscape", "golden hour", "architecture", "clouds"],
  "B0033821": ["street", "night", "neon light", "city", "moody"],
  "B0034354": ["street", "crowd", "city", "daytime", "car"],
  "IMG_0480-Edit": ["skyline", "cityscape", "sunset", "pink"],
  "_MG_0525-Edit": ["cityscape", "dusk", "architecture", "aerial", "night lights"],
  "B0035249": ["bridge", "skyline", "night", "river", "long exposure"],
  "_81A0652": ["cityscape", "sunset", "architecture", "pink", "telephoto"],
  "_81A1372": ["street", "night", "neon light", "crowd", "people"],
  "IMG_20260928_161059_475": ["cityscape", "skyline", "dusk", "clouds", "night lights"],
  "B0037305": ["forest", "fog", "autumn", "tree", "light rays"],
  "IMG20261101164913": ["forest", "tree", "silhouette", "golden hour", "backlight"],
};

// The tags in the language the page opens in, as the app's own AI would write
// them; the vocabulary makes the other language's word an alias.
export default function tryPhotos() {
  const zh = getInitialLocale().startsWith("zh");
  const spelling = new Map(VOCABULARY.concepts.map((concept) => [concept.en, zh ? concept.zh : concept.en]));
  return Object.entries(manifest).map(([name, { rating, ...metadata }]) => ({
    name,
    url: photos[`../../web-photos/${name}`],
    thumb: thumbs[`../../web-photos/previews/${name}`],
    metadata,
    rating,
    tags: (TAGS[name.replace(/\.jpg$/, "")] || []).map((tag) => spelling.get(tag) || tag),
  }));
}
