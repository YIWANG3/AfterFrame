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
