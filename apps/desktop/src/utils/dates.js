// Days and times as the catalog and the filters write them. Imports nothing but math.js, so
// pure modules can use it (utils/format.js pulls in the api client).
import { pad2 } from "./math";

// The day a Date is on here, "2026-03-08": how the date filters store one, and compare them.
export const isoDay = (date) => `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;

// The day it is here, so many whole days back on the calendar: one the clocks change on counts as
// one, and so does one a zone skipped.
export function dayBefore(days, now = new Date()) {
  return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate() - Math.trunc(days))).toISOString().slice(0, 10);
}

// "2024-02" → "2024-02-29": the calendar's, whatever day a zone's clock once skipped.
export function lastDayOfMonth(month) {
  const [year, number] = month.split("-").map(Number);
  return `${month}-${pad2(new Date(Date.UTC(year, number, 0)).getUTCDate())}`;
}

// A date and time with no zone written on it ("2026-10-05 03:37:05").
const ZONELESS_TIME = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/;

// A stored time as a Date, null when it is none. `zoneless` says what a time without a zone
// means. Capture times are the camera's own clock (#147): shown as written, in any zone
// ("local"). Times the catalog stamps itself (an import, a record's update) come from SQLite's
// CURRENT_TIMESTAMP, which is UTC without saying so ("utc"); read as local they were off by the
// viewer's offset, 7 hours in California. A time with its zone on it is that time either way.
export function parseStamp(value, { zoneless = "local" } = {}) {
  if (!value) return null;
  let text = String(value).trim();
  if (ZONELESS_TIME.test(text)) text = `${text.replace(" ", "T")}${zoneless === "utc" ? "Z" : ""}`;
  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? null : date;
}
