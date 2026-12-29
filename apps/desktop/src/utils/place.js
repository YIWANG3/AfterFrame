// A place a photo was put at by hand, as the sidecar describes it
// (place_search.py): how the picker, the Inspector and the toasts write it.
import { regionName } from "./regionName";

export const coordinatesLabel = (place) => `${place.latitude.toFixed(4)}, ${place.longitude.toFixed(4)}`;

// { name, context: [city, country], near }: a bare coordinate's name is itself,
// and nothing is said twice (Singapore, Singapore).
export function placeLabel(place, language) {
  const chinese = String(language || "").toLowerCase().startsWith("zh");
  const pick = (key) => (chinese ? place[`${key}_zh`] : place[`${key}_en`]) || null;
  const name = pick("name") || coordinatesLabel(place);
  const country = (place.country_code && regionName(place.country_code, chinese)) || pick("country");
  const context = [pick("city"), country].filter((part, at, all) => part && part !== name && all.indexOf(part) === at);
  return { name, context, near: pick("near") };
}
