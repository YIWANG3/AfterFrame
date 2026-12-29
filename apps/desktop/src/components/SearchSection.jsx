// The lines around a search's two runs of photos (Gallery `sections`): the
// photos whose words match, and the ones that look like what was described.
import { useTranslation } from "react-i18next";
import { Button } from "../ui";

export default function SearchSection({ section, part, reference, count, prepared, search }) {
  const { t } = useTranslation("nav");
  const pictures = section === "pictures";
  if (part === "foot") {
    return (
      <div className="flex h-full justify-center pt-3">
        <Button size="sm" pill data-testid="search-weaker" onClick={search.showWeaker}>
          {t("search.showWeaker", { count: reference.pictureIds.length - reference.strongIds.length })}
        </Button>
      </div>
    );
  }
  const words = reference.moreWords ? `${reference.words}+` : reference.words;
  const note = !pictures ? null
    : reference.strongIds.length ? null : t(reference.weaker ? "search.onlyWeak" : "search.noStrong");
  return (
    <div className="flex h-[34px] items-center gap-2 whitespace-nowrap px-1 text-[12px]" data-testid={`search-section-${section}`}>
      <h2 className="font-semibold text-text">{t(pictures ? "search.pictures" : "search.words")}</h2>
      {count > 0 && <span className="tabular-nums text-muted2">{pictures ? count : words}</span>}
      {note && <span className="truncate text-muted">{note}</span>}
      {pictures && prepared && <span className="truncate text-muted2">{t("search.prepared", prepared)}</span>}
      <span className="ml-auto flex items-center gap-1.5">
        {!pictures && (reference.moreWords || reference.words > reference.wordIds.length) && (
          <Button size="sm" variant="ghost" data-testid="search-show-words" onClick={search.showWords}>{t("search.showWords", { count: words })}</Button>
        )}
        {search.searchEverywhere && (section === "words" || !reference.wordIds.length) && (
          <Button size="sm" variant="ghost" data-testid="search-everywhere" onClick={search.searchEverywhere}>{t("gallery.searchAll")}</Button>
        )}
      </span>
    </div>
  );
}
