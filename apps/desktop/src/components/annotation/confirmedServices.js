// The services the user has agreed to send photos to. The dialog asks the first
// time; after that one photo goes to the same service without it. Another
// service, or another ChatGPT account, is asked about again.

import { readPref, strings, writePref } from "../../utils/prefs";

const KEY = "annotation.confirmedServices";

// Only the host of an address: the rest can hold a key.
const nameOf = ({ type, baseUrl, account }) => [type, baseUrl ? new URL(baseUrl).host : "", account || ""].join(" ");

export const isConfirmed = (provider) => readPref(KEY, [], strings).includes(nameOf(provider));

export function confirmService(provider) {
  if (!isConfirmed(provider)) writePref(KEY, [...readPref(KEY, [], strings), nameOf(provider)]);
}
