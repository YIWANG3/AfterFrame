// The row over a page of the right-hand panel, and over Crop and Split: its name, and at the
// right what the page has of its own (`children`). It stands outside whatever the page loads by
// itself. There is no way back in it: the rail beside the panel leads everywhere (PhotoRail).

export default function PanelHeader({ title, children }) {
  return (
    <div className="flex h-10 flex-none items-center gap-1 pl-4 pr-2">
      <h3 className="min-w-0 flex-1 truncate text-[13px] font-semibold text-text">{title}</h3>
      {children}
    </div>
  );
}
