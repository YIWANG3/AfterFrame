// The desktop app's bundled sample photos, for the scripted demos.

import manifest from "../../sample-photos/manifest.json";

const photos = import.meta.glob("../../sample-photos/*.jpg", { query: "?url", import: "default", eager: true });
const thumbs = import.meta.glob("../../sample-photos/previews/*.jpg", { query: "?url", import: "default", eager: true });

export default Object.entries(photos).sort().map(([path, url]) => {
  const name = path.split("/").pop();
  return { name, url, thumb: thumbs[`../../sample-photos/previews/${name}`], metadata: manifest[name] };
});
