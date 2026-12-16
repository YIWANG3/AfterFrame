import { bindingProblem, matchBinding, normalizeBinding, shiftedBinding } from "../../shared/shortcuts.mjs";

const TAG_SCOPES = ["global", "library", "gallery", "lightbox"];

// A tag key is live in both library views. A catalog can also be opened
// on a machine with different keys: the app's shortcuts always win.
export function tagKeyConflict(binding, overrides, platform) {
  const action = matchBinding(binding, TAG_SCOPES, overrides, platform);
  if (action) return { action: action.id };
  if (normalizeBinding(binding) !== binding || bindingProblem(binding, "photo.addTags", platform)
    || /^(Shift\+)?(ArrowLeft|ArrowRight|ArrowUp|ArrowDown|Home|End|Space)$/.test(binding)
    || (platform !== "darwin" && binding.split("+").includes("Ctrl"))) {
    return { reserved: true };
  }
  return null;
}

// In the other direction, a rating or flag also claims its Shift variant.
export function tagUsingKey(keys, action, binding) {
  if (!keys || !TAG_SCOPES.includes(action?.scope)) return null;
  return keys.get(binding) || (action.advance && keys.get(shiftedBinding(binding))) || null;
}
