// The search field in the toolbar of a library page: People, Tags, stickers and
// the manager's three tabs. It narrows what the page has loaded. (The gallery's
// box finds photos and does much more: SearchBox.jsx.)
import { Search } from "lucide-react";
import { cx } from "../ui";
import { ownsKeys } from "../ui/layers";

// `className`: how it shares the toolbar's room with the title beside it.
export default function ToolbarSearch({ query, onChange, placeholder, className, testId }) {
  return (
    <label className={cx("relative block min-w-[96px] max-w-[176px]", className)}>
      <Search className="pointer-events-none absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
      <input
        value={query}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          // Escape empties the box; in an empty one it is the page's. While a
          // word is composed (pinyin) it only drops that, a menu that is open
          // has it first, and with a modifier it may be a shortcut. Held down it
          // is one press, which may have closed what was over the page.
          if (event.key !== "Escape" || !query || event.nativeEvent.isComposing || !ownsKeys(null)) return;
          if (event.repeat || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
          event.stopPropagation();
          onChange("");
        }}
        placeholder={placeholder}
        aria-label={placeholder}
        // Quick Jump opens from inside it as well (App.jsx).
        data-toolbar-search="true"
        data-testid={testId}
        className="h-[34px] w-full rounded-full bg-transparent py-0 pl-7 pr-2 text-[12px] text-text outline-none placeholder:text-muted2"
      />
    </label>
  );
}
