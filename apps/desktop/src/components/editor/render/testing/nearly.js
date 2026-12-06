// Two values the same but for what float arithmetic does to the last digits of a number:
// for the tests that hold a way of drawing against another, whose numbers are worked out
// in another order. Only tests import this.

const NUMBER = /-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/gi;

const near = (a, b, eps) => a === b || Math.abs(a - b) <= eps * Math.max(1, Math.abs(a), Math.abs(b));

// A string with numbers in it (a canvas font, "italic 700 37.49999999px …") is the same
// where its words are and its numbers are near.
function nearText(a, b, eps) {
  if (a === b) return true;
  const words = (text) => text.replace(NUMBER, "#");
  if (words(a) !== words(b)) return false;
  const [x, y] = [a.match(NUMBER) ?? [], b.match(NUMBER) ?? []];
  return x.every((value, i) => near(Number(value), Number(y[i]), eps));
}

const isPlain = (value) => value && typeof value === "object" && !Array.isArray(value);

/**
 * Where two values differ, as paths ("[3].x"): numbers by more than `eps` of the larger
 * (and 1), numbers in strings likewise, objects by their keys, a key whose value is
 * undefined being one it has not.
 */
export function differences(a, b, { eps = 1e-9, at = "" } = {}) {
  if (typeof a === "number" && typeof b === "number") return near(a, b, eps) || (Number.isNaN(a) && Number.isNaN(b)) ? [] : [`${at}: ${a} ≠ ${b}`];
  if (typeof a === "string" && typeof b === "string") return nearText(a, b, eps) ? [] : [`${at}: "${a}" ≠ "${b}"`];
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return [`${at}: ${a.length} items ≠ ${b.length}`];
    return a.flatMap((item, i) => differences(item, b[i], { eps, at: `${at}[${i}]` }));
  }
  if (isPlain(a) && isPlain(b)) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    return [...keys].flatMap((key) => differences(a[key], b[key], { eps, at: `${at}.${key}` }));
  }
  return Object.is(a, b) ? [] : [`${at}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`];
}
