// Which of a template's elements the user changed (docs/edit-document.md, U2): those whose
// override has more than the eye and the lock, which are no change of how it looks. A field
// changed back by hand still counts, until it is restored (frameCommands.restoreElement), as
// Edited does. One detached is no element of the template's any more.

const FLAGS = new Set(["visible", "locked"]);

const isChangedOverride = (override) => !!override && typeof override === "object" && Object.keys(override).some((field) => !FLAGS.has(field));

/** The keys of an instance's changed elements, in its overrides' order. */
export function changedKeysOf(instance) {
  const detached = instance.detached ?? [];
  return Object.entries(instance.overrides ?? {})
    .filter(([key, override]) => isChangedOverride(override) && !detached.includes(key))
    .map(([key]) => key);
}

/** Whether one of them is. */
export function isChanged(instance, key) {
  const overrides = instance.overrides ?? {};
  return Object.hasOwn(overrides, key) && isChangedOverride(overrides[key]) && !(instance.detached ?? []).includes(key);
}

/**
 * What the inspector puts back at once of an element, by the control that writes it: group →
 * the names of its fields in an override. Where the element is, its angle, its name and the
 * style preset it was given are of no group: no control in the inspector is of one alone.
 */
export const RESTORE_GROUPS = Object.freeze({
  words: /^(text|bind)$/,
  font: /^fontFamily$/,
  weight: /^(fontWeight|bold)$/,
  decoration: /^(italic|underline|strikethrough|textCase|align)$/,
  size: /^fontSize$/,
  tracking: /^tracking$/,
  lineHeight: /^lineHeight$/,
  fill: /^(fill|gradient|autoColor$)/,
  opacity: /^opacity$/,
  stroke: /^stroke/,
  corner: /^cornerRadius$/,
  corners: /^(sides|points)$/,
  inner: /^inner$/,
  background: /^bg/,
  shadow: /^shadow/,
  glow: /^glow/,
  height: /^height$/,
  outline: /^outline/,
  logo: /^(source|pixels|natural)$/,
  logoColor: /^tint$/,
});

/** The fields of a group that are changed of an element. */
export function changedFieldsOf(instance, key, group) {
  return isChanged(instance, key) ? Object.keys(instance.overrides[key]).filter((field) => RESTORE_GROUPS[group].test(field)) : [];
}

/** The groups something is changed of, in their order here. */
export const changedGroupsOf = (instance, key) => Object.keys(RESTORE_GROUPS).filter((group) => changedFieldsOf(instance, key, group).length > 0);

/**
 * What of its template the user changed and deleted, in the template's order: { changed,
 * deleted }, keys of `keys` (resolveInstance.elementKeys of its template). One deleted is
 * not among the changed: it is not there to be seen, and putting it back restores it.
 */
export function changesOf(instance, keys) {
  const hidden = instance.hidden ?? [];
  return {
    changed: keys.filter((key) => !hidden.includes(key) && isChanged(instance, key)),
    deleted: keys.filter((key) => hidden.includes(key)),
  };
}
