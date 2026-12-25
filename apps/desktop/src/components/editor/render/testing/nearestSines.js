// Puts in place of Math.sin and Math.cos the number nearest to each, for calls that are kept
// to the last digit (saveDocument.calls.test.js). JavaScript leaves that digit to whoever
// built the engine: of the 84 the save's corpus asks for, Homebrew's Node 25 has three that
// Electron 43 has not (which gives the nearest), and one of them is seen in a call.
//
// Imported before anything else, for what is worked out with them as it is loaded. It lasts
// as long as the test file it is in. Only tests import this.

// In whole 2^-128ths: far more digits than a number has, so that the last step alone rounds.
const BITS = 128n;
const ONE = 1n << BITS;

// x − x³/3! + x⁵/5! … (`first` 1), or 1 − x²/2! + x⁴/4! … (0), until nothing is left to add.
function series(x, first) {
  const at = BigInt(x * 2 ** 100) << (BITS - 100n);
  const square = (at * at) >> BITS;
  let sum = 0n;
  let term = first ? at : ONE;
  for (let n = first + 1; term !== 0n; n += 2) {
    sum += term;
    term = -((term * square) >> BITS) / BigInt(n * (n + 1));
  }
  return Number(sum) / 2 ** Number(BITS);
}

// For any number, as the engine's own is: the corpus has no angle the series is not for, but
// a change may bring one, and is to fail by the calls it moves, not in here.
const nearest = (first, engines) => {
  const known = new Map();
  return (x) => {
    // So small that x³/6 and x²/2 are less than half a last digit of x and of 1. Zero too:
    // its own sine, of either sign.
    if (Math.abs(x) < 2 ** -27) return first ? x : 1;
    // Not a number, without end, or so many turns that the series would take its time.
    if (!(Math.abs(x) < 1000)) return engines(x);
    if (!known.has(x)) known.set(x, series(x, first));
    return known.get(x);
  };
};

Math.sin = nearest(1, Math.sin);
Math.cos = nearest(0, Math.cos);
