// The services the user has agreed to send photos to. The dialog asks the first
// time; after that one photo goes to the same service without it. Another
// service, or another ChatGPT account, is asked about again.

import { readPref, strings, writePref } from "../../utils/prefs";

const KEY = "annotation.confirmedServices";

// None for an address with a password or parameters: those can be a key, which
// isn't kept here, so it is asked about each time.
function nameOf({ type, baseUrl, account }) {
  const url = baseUrl ? new URL(baseUrl) : null;
  if (url && (url.username || url.password || url.search)) return null;
  return [type, url ? url.origin + url.pathname : "", account || ""].join(" ");
}

export const isConfirmed = (provider) => readPref(KEY, [], strings).includes(nameOf(provider));

export function confirmService(provider) {
  const name = nameOf(provider);
  if (name && !isConfirmed(provider)) writePref(KEY, [...readPref(KEY, [], strings), name]);
}
