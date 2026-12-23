import { useTranslation } from "react-i18next";
import { fileName } from "../utils/format";

function Details({ result, t }) {
  return (
    <span className="tabular-nums">
      {result.width} × {result.height} · {result.bytes.toLocaleString()} B
      {result.copied && " · " + t("compress.copied")}
      {result.quality && " · " + t("compress.used", { quality: result.quality })}
    </span>
  );
}

export default function PhotoExportResults({ completed, rows, retry, cancelled }) {
  const { t } = useTranslation("app", { keyPrefix: "exportPhotos" });
  const issues = rows?.filter((row) => row.problem || row.miss || retry) ?? [];
  if (!issues.length && !completed.length) return null;
  return (
    <div className="mt-3 space-y-2">
      {cancelled && <p role="status">{t("compress.stopped")}</p>}
      {retry && !!rows?.length && <p className="font-medium">{t("remaining", { count: rows.length })}</p>}
      {!!issues.length && (
        <ul className="max-h-40 space-y-2 overflow-auto rounded-lg bg-app p-2">
          {issues.map(({ item, problem, miss }) => (
            <li key={item.asset_id} className="flex flex-wrap justify-between gap-x-2">
              <span className="break-all">{fileName(item.image_path)}</span>
              {miss ? (
                <div className="w-full">
                  <p className="text-error">{t(miss.shrink ? "compress.overMinimum" : "compress.over")}</p>
                  {t("compress.smallest")} <Details result={miss} t={t} />
                </div>
              ) : (
                <span className={problem && problem !== "multiple" ? "text-error" : "text-muted"}>
                  {t(problem || "compress.waiting")}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {!!completed.length && (
        <>
          <p className="font-medium">{t("done", { count: completed.length })}</p>
          <ul className="max-h-44 space-y-2 overflow-auto rounded-lg bg-app p-2">
            {completed.map((result) => (
              <li key={result.path} className="flex flex-col" title={result.path}>
                <span className="break-all">{fileName(result.path)}</span>
                <span className="text-muted"><Details result={result} t={t} /></span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
