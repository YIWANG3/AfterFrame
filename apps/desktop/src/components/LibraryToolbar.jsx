import ToolbarSearch from "./ToolbarSearch";

// Compact library views (Stickers and People) use the same floating toolbar
// shell as the asset gallery, while supplying only the actions they need.
export default function LibraryToolbar({
  icon: Icon,
  title,
  count,
  meta,
  actions,
  query,
  onQueryChange,
  searchPlaceholder,
}) {
  return (
    <div className="app-toolbar library-toolbar relative z-50 flex h-11 items-center gap-1 bg-chrome px-2.5">
      {/* Space goes to the title's own width first, then to the search up to
          its widest, then to the title block; running short, the search
          shrinks to its narrowest before the title truncates. */}
      <div className="ml-2 mr-2 flex min-w-0 flex-auto items-center gap-2 text-muted2">
        {Icon ? <Icon className="h-4 w-4 shrink-0" /> : null}
        <h1 className="truncate text-[13px] font-semibold tracking-[-0.01em] text-text">{title}</h1>
        <span className="shrink-0 text-[12px] text-muted3">· {count}</span>
        {meta}
      </div>

      {actions}

      {/* A page with nothing to search (Statistics) passes no onQueryChange. */}
      {onQueryChange ? (
        <ToolbarSearch className="grow-[1000] basis-0" query={query} onChange={onQueryChange} placeholder={searchPlaceholder} />
      ) : null}
    </div>
  );
}
