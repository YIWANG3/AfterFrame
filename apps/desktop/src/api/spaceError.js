// Electron sends the rejection as text, including an IPC prefix. A failed
// disk write won't work on a second attempt through the canvas either.
export function spaceMessage(error, t) {
  const message = String(error?.message ?? error);
  if (/\bAF_SPACE_UNKNOWN\b/.test(message)) return t("common:space.unknown");
  if (/\b(?:ENOSPC|EDQUOT)\b|no space left on device|disk quota exceeded|not enough space on the disk/i.test(message)) {
    return t("common:space.full");
  }
  return null;
}
