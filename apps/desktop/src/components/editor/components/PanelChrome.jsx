// The glassy card on the right of the editor, under the insert bar and beside the rail, that
// holds the panel of what is selected, a page over it, or Crop or Split. It takes what those
// leave of the grid they stand in; the panels give it their root (data-editor-panel), a column of
// that height, with the part that scrolls between what stands over and under it.

export default function PanelChrome({ ref, children }) {
  return (
    <div
      ref={ref}
      className="pointer-events-auto col-start-1 row-start-2 overflow-hidden rounded-xl border border-border/60 bg-chrome/95 shadow-overlay backdrop-blur-xl"
      data-editor-wheel-scope="panel"
    >
      {children}
    </div>
  );
}
