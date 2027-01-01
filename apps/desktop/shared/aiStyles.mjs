// One change to the user's repaint styles, made to the list as it is saved, in the main process
// (or the browser): what the panel shows can be an older one, or the built-in ones where the
// saved can't be read. `builtIn`: what the list starts from where none is saved.
export function applyAiStyleChange(saved, { kind, style, id }, builtIn) {
  const styles = Array.isArray(saved) ? saved : builtIn;
  switch (kind) {
    case "start": // none to choose from: the built-in ones
      return styles.length ? styles : builtIn;
    case "save": // over the one of its id, or as a new one
      return styles.some((one) => one.id === style.id)
        ? styles.map((one) => (one.id === style.id ? { ...one, ...style } : one))
        : [...styles, style];
    case "delete":
      return styles.filter((one) => one.id !== id);
    default:
      throw new Error("Unknown AI style change.");
  }
}
