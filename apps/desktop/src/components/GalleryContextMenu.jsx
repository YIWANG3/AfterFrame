// The gallery's right-click menu: its items, the submenus a few of them open,
// and the menu itself, portaled to the body and kept inside the window.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Download, FileSpreadsheet, FolderInput, FolderPlus, FolderMinus, ChevronRight, Columns2, Play, LayoutGrid, Eye, LocateFixed, MapPin, Pencil, Trash2, Trash, Sparkles, Link2, Type, ExternalLink, RefreshCw, Flag, Tag, X, Copy, Images, ScanText, ScanSearch, Album, Settings2, Files, Unlink } from "lucide-react";
import { FlagOff } from "../ui/washedIcons";
import api from "../api";
import { useSmallImageAvailable } from "../hooks/useCopySmallImage";
import { Z } from "../ui";
import { menuOrigin } from "../ui/surfaces";
import useDismiss from "../ui/useDismiss";
import { LOCKED_HINT_KEY } from "./DesktopOnly";
import { formatKeys, shortcutLabel } from "../shortcuts/store";
import { flattenForPicker } from "./folderTree";
import { submenuPlacement } from "./submenuPlacement";

function MenuItem({ icon: Icon, label, shortcut, onClick, locked = false, disabled = false, children, action }) {
  const { t: tc } = useTranslation("common");
  const [subOpen, setSubOpen] = useState(false);
  // Where the open submenu sits, once measured (submenuPlacement).
  const [placement, setPlacement] = useState(null);
  const subRef = useRef(null);
  const timerRef = useRef(null);
  // A desktop-only command stays visible but inert on the web.
  const hasSub = !!children && !locked;

  // Measured before it is painted, so it never shows past the window's edge.
  useLayoutEffect(() => {
    if (!subOpen || !subRef.current) {
      setPlacement(null);
      return;
    }
    setPlacement(submenuPlacement(subRef.current.getBoundingClientRect(), { width: window.innerWidth, height: window.innerHeight }));
  }, [subOpen]);

  useEffect(() => () => clearTimeout(timerRef.current), []);

  function enterItem() {
    if (timerRef.current) clearTimeout(timerRef.current);
    if (hasSub) setSubOpen(true);
  }
  function leaveItem() {
    timerRef.current = setTimeout(() => setSubOpen(false), 200);
  }

  if (hasSub) {
    return (
      <div className="relative" onMouseEnter={enterItem} onMouseLeave={leaveItem}>
        <button
          type="button"
          className="flex w-full cursor-pointer rounded-md items-center justify-between px-3 py-1.5 text-[12px] text-muted hover:bg-hover hover:text-text"
          aria-expanded={subOpen}
          onClick={enterItem}
        >
          <span className="flex items-center gap-2.5">
            {Icon && <Icon className="h-4 w-4" />}
            {label}
          </span>
          <ChevronRight className="h-3 w-3 text-muted2" />
        </button>
        {subOpen && (
          <div
            ref={subRef}
            data-submenu="true"
            className={[
              "absolute top-0 z-50 w-max min-w-[160px] rounded-md border border-border/60 bg-chrome p-1 shadow-menu",
              placement?.toLeft ? "right-full mr-1" : "left-full ml-1",
            ].join(" ")}
            style={{ top: placement?.top || 0, backgroundColor: "rgb(var(--chrome-bg))" }}
          >
            {children}
          </div>
        )}
      </div>
    );
  }

  return (
    <button
      type="button"
      className={[
        "flex w-full rounded-md items-center justify-between px-3 py-1.5 text-left text-[12px]",
        locked || disabled ? "cursor-default text-muted2" : "cursor-pointer text-muted hover:bg-hover hover:text-text",
      ].join(" ")}
      title={locked ? tc(LOCKED_HINT_KEY) : undefined}
      data-gallery-action={action}
      disabled={disabled}
      onClick={locked || disabled ? undefined : onClick}
    >
      <span className="flex items-center gap-2.5">
        {Icon && <Icon className="h-4 w-4" />}
        {label}
      </span>
      {!locked && shortcut && <span className="ml-4 text-[10px] text-muted2">{shortcut}</span>}
    </button>
  );
}

// A submenu entry with the key that does the same from the keyboard.
function SubMenuItem({ icon: Icon, label, shortcut, onClick, ...rest }) {
  return (
    <button
      type="button"
      className="flex w-full cursor-pointer items-center justify-between gap-4 whitespace-nowrap rounded-md px-3 py-1.5 text-left text-[12px] text-muted hover:bg-hover hover:text-text"
      onClick={onClick}
      {...rest}
    >
      <span className="flex items-center gap-2.5">
        {Icon && <Icon className="h-4 w-4" />}
        {label}
      </span>
      {shortcut ? <span className="text-[10px] text-muted2">{shortcut}</span> : null}
    </button>
  );
}

// How many of the photos have a RAW to unlink or could be matched again
// (useRawLinks countRaws): at once for rows the gallery has whole.
function useRawCounts(rawLinks, ids) {
  const [counts, setCounts] = useState(() => {
    const now = rawLinks?.countRaws(ids);
    return typeof now?.then === "function" ? { asked: now } : now;
  });
  const asked = counts?.asked;
  useEffect(() => {
    if (!asked) return undefined;
    let live = true;
    asked.then((next) => { if (live) setCounts(next); }).catch(() => { if (live) setCounts(null); });
    return () => { live = false; };
  }, [asked]);
  return { linked: counts?.linked || 0, rematchable: counts?.rematchable || 0 };
}

export default function ContextMenu({ x, y, item, assetIds, hasAudio, collections, activeCollectionId, removeFromSubtree = false, targetFolderId = null, editors, onAddTo, onMoveTo, onRemoveFrom, onReveal, onShowInAllAssets, onFindSimilar, onRefreshFromDisk, onEdit, onOpenWith, onManageEditors, onDeleteFromCatalog, onDeleteFromDisk, onCopy, onCopySmallImage, onCopyPath, onCopyName, onTransferFiles, onExport, onExportPickList, onCompare, onSlideshow, onCollage, onAnnotate, onReadText, onFlag, onAddTags, onRemoveTags, onSetLocation, rawLinks, onClose }) {
  const { t, i18n } = useTranslation("nav");
  const canCopySmall = useSmallImageAvailable(item, onCopySmallImage && (assetIds?.length ?? 1) === 1);
  const ids = assetIds?.length ? assetIds : [item.asset_id];
  const rawCounts = useRawCounts(rawLinks, ids);
  const menuRef = useRef(null);
  useDismiss(menuRef, onClose);

  // Clamp menu position to viewport
  const [pos, setPos] = useState({ x, y });
  useLayoutEffect(() => {
    if (!menuRef.current) return;
    // Layout dimensions exclude the entrance animation.
    const rect = { width: menuRef.current.offsetWidth, height: menuRef.current.offsetHeight };
    let nx = x, ny = y;
    if (x + rect.width > window.innerWidth - 8) nx = x - rect.width;
    if (y + rect.height > window.innerHeight - 8) ny = Math.max(8, y - rect.height);
    setPos({ x: nx, y: ny });
  }, [x, y, rawCounts.linked, rawCounts.rematchable]);

  // Folders nest: depth-first, each indented by its depth.
  const manualFolders = flattenForPicker(collections, { locale: i18n.language });
  // The target folder (the B key's) leads the list, with its key.
  const targetFolder = manualFolders.find(({ folder }) => folder.collection_id === targetFolderId)?.folder || null;
  const otherFolders = targetFolder ? manualFolders.filter(({ folder }) => folder !== targetFolder) : manualFolders;
  const inActiveFolder = !!activeCollectionId;
  // Move: out of the collection on screen, into any other.
  const moveTargets = inActiveFolder && onMoveTo ? manualFolders.filter(({ folder }) => folder.collection_id !== activeCollectionId) : [];
  const folderRows = (list, onPick, testId) => list.map(({ folder: col, depth }) => (
    <button
      key={col.collection_id}
      type="button"
      data-folder-depth={depth}
      data-menu-folder={testId ? col.collection_id : undefined}
      className="flex w-full cursor-pointer rounded-md items-center gap-2.5 py-1.5 pr-3 text-left text-[12px] text-muted hover:bg-hover hover:text-text"
      style={{ paddingLeft: `${12 + depth * 14}px` }}
      onClick={() => { onPick(col.collection_id); onClose(); }}
    >
      <Album className="h-4 w-4 shrink-0" />
      <span className="truncate">{col.name}</span>
    </button>
  ));

  return createPortal(
    <div
      data-testid="gallery-context-menu"
      ref={menuRef}
      className="motion-popover fixed min-w-[200px] rounded-md border border-border/60 bg-chrome p-1 shadow-menu"
      style={{ left: `${pos.x}px`, top: `${pos.y}px`, transformOrigin: menuOrigin(x, y, pos.x, pos.y), zIndex: Z.popover }}
    >
      {item.asset_type !== "audio" && <MenuItem action="edit" icon={Pencil} label={t("gallery.menu.edit")} shortcut={shortcutLabel("photo.edit")} onClick={() => { onEdit?.(item.image_path); onClose(); }} />}
      {onManageEditors && (
        <MenuItem icon={ExternalLink} label={assetIds.length > 1 ? t("gallery.menu.openWithMany", { count: assetIds.length }) : t("gallery.menu.openWith")}>
          {editors?.length > 0 && (
            <>
              <div className="popover-scroll max-h-[min(60vh,420px)] overflow-y-auto">
                {editors.map((ed) => (
                  <button
                    key={ed.appPath}
                    type="button"
                    title={ed.appPath}
                    className="flex w-full max-w-[300px] cursor-pointer items-center gap-2.5 rounded-md px-3 py-1.5 text-left text-[12px] text-muted hover:bg-hover hover:text-text"
                    onClick={() => { onOpenWith(ed.appPath); onClose(); }}
                  >
                    {ed.icon ? <img src={ed.icon} alt="" className="h-4 w-4 shrink-0" /> : <ExternalLink className="h-4 w-4 shrink-0" />}
                    <span className="truncate">{ed.label}</span>
                    {ed.isDefault && <span aria-hidden="true" className="ml-auto shrink-0 pl-3 text-[10px] text-muted2">{shortcutLabel("photo.openExternal")}</span>}
                  </button>
                ))}
              </div>
              <div className="my-1 border-t border-border/40" />
            </>
          )}
          <SubMenuItem icon={Settings2} label={t("gallery.menu.manageEditors")} onClick={() => { onClose(); onManageEditors(); }} />
        </MenuItem>
      )}
      {onSlideshow && (
        <MenuItem icon={Play} label={t("slideshow.start")} onClick={() => { onSlideshow(assetIds, item.asset_id); onClose(); }} />
      )}
      {!hasAudio && assetIds?.length === 2 && (
        <MenuItem icon={Columns2} label={t("gallery.menu.compare")} shortcut={shortcutLabel("photo.compare")} onClick={() => { onCompare?.(assetIds); onClose(); }} />
      )}
      {!hasAudio && assetIds?.length >= 2 && (
        <MenuItem icon={LayoutGrid} label={t("gallery.menu.collage")} onClick={() => { onCollage?.(assetIds); onClose(); }} />
      )}
      {onShowInAllAssets && (
        <MenuItem icon={LocateFixed} label={t("gallery.menu.showInAllAssets")} onClick={() => { onShowInAllAssets(item.asset_id); onClose(); }} />
      )}
      {item.asset_type !== "audio" && onFindSimilar && (
        <MenuItem icon={ScanSearch} label={t("gallery.menu.findSimilar")} onClick={() => { onFindSimilar(item.asset_id); onClose(); }} />
      )}

      <div role="separator" className="my-1 border-t border-border/40" />
      {(onFlag || onAddTags || onRemoveTags) && (
        <MenuItem icon={Tag} label={t("gallery.menu.flagsAndTags")}>
          {onFlag && (
            <>
              <SubMenuItem icon={Flag} label={t("flag.pick")} shortcut={shortcutLabel("flag.pick")} data-menu-flag="pick" onClick={() => { onFlag("pick"); onClose(); }} />
              <SubMenuItem icon={FlagOff} label={t("flag.reject")} shortcut={shortcutLabel("flag.reject")} data-menu-flag="reject" onClick={() => { onFlag("reject"); onClose(); }} />
              <SubMenuItem icon={X} label={t("flag.none")} shortcut={shortcutLabel("flag.none")} data-menu-flag="none" onClick={() => { onFlag("none"); onClose(); }} />
            </>
          )}
          {onFlag && (onAddTags || onRemoveTags) && <div className="my-1 border-t border-border/40" />}
          {onAddTags && (
            <SubMenuItem icon={Tag} label={t("gallery.menu.addTags", { count: assetIds.length })} shortcut={shortcutLabel("photo.addTags")} onClick={() => { onAddTags(); onClose(); }} />
          )}
          {onRemoveTags && (
            <SubMenuItem icon={Tag} label={t("gallery.menu.removeTags", { count: assetIds.length })} shortcut={shortcutLabel("photo.removeTags")} onClick={() => { onRemoveTags(); onClose(); }} />
          )}
        </MenuItem>
      )}
      {onSetLocation && (
        <MenuItem action="set-location" icon={MapPin} label={t("gallery.menu.setLocation")} onClick={() => { onSetLocation(); onClose(); }} />
      )}
      {onReadText && (
        <MenuItem icon={ScanText} label={t("ocr.read")}
          onClick={() => { onReadText({ assetIds: assetIds?.length ? assetIds : [item.asset_id] }); onClose(); }} />
      )}
      {!hasAudio && <MenuItem icon={Sparkles} label={t("gallery.menu.annotate")} locked={!api.can("annotation")}>
        <button
          type="button"
          className="flex w-full cursor-pointer rounded-md items-center gap-2.5 whitespace-nowrap px-3 py-1.5 text-left text-[12px] text-muted hover:bg-hover hover:text-text"
          onClick={() => { onAnnotate?.(assetIds || [item.asset_id], { onlyMissing: true }); onClose(); }}
        >
          {t("gallery.menu.annotateSkip", { suffix: assetIds?.length > 1 ? ` ${assetIds.length}` : "" })}
        </button>
        <button
          type="button"
          className="flex w-full cursor-pointer rounded-md items-center gap-2.5 whitespace-nowrap px-3 py-1.5 text-left text-[12px] text-muted hover:bg-hover hover:text-text"
          onClick={() => { onAnnotate?.(assetIds || [item.asset_id], { onlyMissing: false }); onClose(); }}
        >
          {t("gallery.menu.reannotate", { suffix: assetIds?.length > 1 ? ` ${assetIds.length}` : "" })}
        </button>
      </MenuItem>}

      {(manualFolders.length > 0 || inActiveFolder) && (
        <div role="separator" className="my-1 border-t border-border/40" />
      )}

      {manualFolders.length > 0 && (
        <MenuItem icon={FolderPlus} label={t("gallery.menu.addToFolder")}>
          {targetFolder && (
            <button
              type="button"
              data-target-folder="true"
              className="flex w-full cursor-pointer items-center gap-2.5 rounded-md px-3 py-1.5 text-left text-[12px] text-muted hover:bg-hover hover:text-text"
              onClick={() => { onAddTo(targetFolder.collection_id); onClose(); }}
            >
              <Album className="h-4 w-4 shrink-0" />
              <span className="min-w-0 flex-1 truncate">{targetFolder.name}</span>
              {/* A visual hint only: the button's name stays the folder's. */}
              <span className="text-[10px] text-muted2" aria-hidden="true">{shortcutLabel("folder.addToTarget")}</span>
            </button>
          )}
          {targetFolder && otherFolders.length > 0 && <div className="my-1 border-t border-border/40" />}
          <div className="popover-scroll max-h-[min(60vh,420px)] overflow-y-auto">
            {folderRows(otherFolders, onAddTo)}
          </div>
        </MenuItem>
      )}

      {moveTargets.length > 0 && (
        <MenuItem icon={FolderInput} label={t("gallery.menu.moveToFolder")}>
          <div className="popover-scroll max-h-[min(60vh,420px)] overflow-y-auto">
            {folderRows(moveTargets, onMoveTo, "move")}
          </div>
        </MenuItem>
      )}

      {inActiveFolder && (
        // Showing the subfolders' photos too, a photo leaves all of them
        // (useCollections.js removeFromCollection), and the label says so.
        <MenuItem icon={FolderMinus} label={t(removeFromSubtree ? "gallery.menu.removeFromFolderTree" : "gallery.menu.removeFromFolder")} onClick={() => { onRemoveFrom(); onClose(); }} />
      )}

      <div role="separator" className="my-1 border-t border-border/40" />
      <MenuItem icon={Eye} label={t("gallery.menu.reveal")} shortcut={shortcutLabel("photo.reveal")} locked={!api.can("fileSystem")} onClick={() => { onReveal?.(); onClose(); }} />
      <MenuItem icon={Copy} label={t("gallery.menu.copy")} shortcut={formatKeys("Mod+KeyC")} locked={!api.can("fileSystem")} onClick={() => { onCopy?.(); onClose(); }} />
      <MenuItem icon={Files} label={t("gallery.menu.fileActions")}>
        {onExport && (
          <MenuItem icon={Download} label={t("gallery.menu.export")} shortcut={shortcutLabel("app.export")} onClick={() => { onExport(assetIds); onClose(); }} />
        )}
        {onCopySmallImage && (
          <MenuItem icon={Images} label={t("gallery.menu.copySmallImage")} disabled={!canCopySmall} onClick={() => { onCopySmallImage(item); onClose(); }} />
        )}
        {onExportPickList && (
          <MenuItem icon={FileSpreadsheet} label={t("gallery.menu.exportPickList")} onClick={() => { onExportPickList(assetIds || [item.asset_id]); onClose(); }} />
        )}
        <MenuItem icon={Link2} label={t("gallery.menu.copyPath")} locked={!api.can("fileSystem")} onClick={() => { onCopyPath?.(); onClose(); }} />
        <MenuItem icon={Type} label={t("gallery.menu.copyName")} onClick={() => { onCopyName?.(); onClose(); }} />
        {/* The files to a folder on disk, a paired RAW with its photo; after a move the photos point at their new place. */}
        {onTransferFiles && (
          <>
            <MenuItem icon={Copy} label={t("sidebar.copyFilesTo")} onClick={() => { onTransferFiles("copy"); onClose(); }} />
            <MenuItem icon={FolderInput} label={t("sidebar.moveFilesTo")} onClick={() => { onTransferFiles("move"); onClose(); }} />
          </>
        )}
        <div className="my-1 border-t border-border/40" />
        <MenuItem
          icon={RefreshCw}
          label={t("gallery.menu.refreshFromDisk", { count: assetIds?.length || 1 })}
          locked={!api.can("fileSystem")}
          onClick={() => { void onRefreshFromDisk?.(assetIds || [item.asset_id]); onClose(); }}
        />
      </MenuItem>

      {/* The RAW matched to a photo (Add RAW Sources), taken off it or looked for again. */}
      {rawCounts.linked > 0 && (
        <MenuItem icon={Unlink} action="unlink-raw" label={ids.length > 1 ? t("gallery.menu.unlinkRaws", { count: rawCounts.linked }) : t("gallery.menu.unlinkRaw")} onClick={() => { void rawLinks.unlink(ids); onClose(); }} />
      )}
      {rawCounts.rematchable > 0 && (
        <MenuItem icon={RefreshCw} action="rematch-raw" label={ids.length > 1 ? t("gallery.menu.rematchRaws", { count: rawCounts.rematchable }) : t("gallery.menu.rematchRaw")} onClick={() => { void rawLinks.rematch(ids); onClose(); }} />
      )}

      <div role="separator" className="my-1 border-t border-border/40" />
      <MenuItem icon={Trash2} label={t("gallery.menu.delete")} shortcut={shortcutLabel("photo.delete")} onClick={() => { onDeleteFromCatalog?.(); onClose(); }} />
      <MenuItem icon={Trash} label={t("gallery.menu.deleteFromDisk")} shortcut={shortcutLabel("photo.trash")} locked={!api.can("fileSystem")} onClick={() => { onDeleteFromDisk?.(); onClose(); }} />
    </div>,
    document.body,
  );
}
