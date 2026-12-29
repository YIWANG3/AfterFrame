// What a button of the lightbox's toolbar does, and its key, under it while the pointer rests on
// it (index.css, .lightbox-tip): sooner than the system's own title, which it stands in for. The
// button has the name for a screen reader (aria-label), so this is only seen.

export default function Tip({ label, shortcut = null }) {
  return (
    <span aria-hidden="true" className="lightbox-tip">
      {label}
      {shortcut && <kbd>{shortcut}</kbd>}
    </span>
  );
}
