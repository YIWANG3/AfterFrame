// The glassy card on the right of the editor, beside the rail, that holds the panel of what is
// selected, a page over it, or Crop or Split. The panels give it their root
// (data-editor-panel), a column of its height, with the part that scrolls between what stands
// over and under it. With none to show it is hidden, not taken away: a page kept for later (the
// repaint's) stays in it.

export default function PanelChrome({ ref, isShown, children }) {
  return (
    <div
      ref={ref}
      hidden={!isShown}
      className={[
        "pointer-events-auto min-w-0 flex-1 overflow-hidden rounded-xl border border-border/60 bg-chrome/95 shadow-overlay backdrop-blur-xl",
        isShown ? "" : "hidden",
      ].join(" ")}
      data-editor-wheel-scope="panel"
    >
      {children}
    </div>
  );
}
