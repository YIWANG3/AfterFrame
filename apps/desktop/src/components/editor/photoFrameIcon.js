import { createLucideIcon } from "lucide-react";

// The insert bar's Frame, and a template in the layers panel: a photo in a frame with an
// info bar below it. (Lucide's Frame is a hash mark that reads as Crop next to it.)
export const PhotoFrame = createLucideIcon("photo-frame", [
  ["rect", { x: "3", y: "3", width: "18", height: "18", rx: "2", key: "frame" }],
  ["rect", { x: "7", y: "7", width: "10", height: "7", rx: "1", key: "photo" }],
  ["path", { d: "M8 17.5h4", key: "bar" }],
]);
