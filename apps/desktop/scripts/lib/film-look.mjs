// Film as dyes, a formula of ours over encoded sRGB, for make-built-in-luts.mjs. A colour is
// density, one dye over another, so more of it is darker, not only more colourful; then comes the
// paper: its curve, its black and its white. What steers a colour changes smoothly: where it turned
// at once there would be a line in a sky.
const clamp = (v) => Math.min(1, Math.max(0, v));
const luma = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const toLinear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const toCode = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
const ROOT3 = Math.sqrt(3);
const SKIN = 16; // the hue of skin and lips, in degrees

// 1 at a hue, falling off smoothly to 0 at `width` degrees from it.
const near = ([r, g, b], hue, width) => {
  const at = Math.atan2(ROOT3 * (g - b), 2 * r - g - b) * 180 / Math.PI;
  const away = Math.abs(((at - hue + 900) % 360) - 180) / width;
  return away >= 1 ? 0 : 0.5 + 0.5 * Math.cos(Math.PI * away);
};

// Into 0 to 1 by a bend, not a stop; a gray (v === light) stays what it is.
const bend = (q) => (q + Math.sqrt(q * q + 0.06) - 1 - Math.sqrt(1.06)) / 2 + 1;
const within = (v, light) => {
  const low = light * bend(v / light);
  return 1 - (1 - light) * bend((1 - low) / (1 - light));
};

// Greens towards olive, blues towards cyan, reds towards orange, by so many degrees, each about as
// light as it was.
const turn = (c, { green, blue, red }) => {
  const light = luma(c);
  if (light <= 0 || light >= 1) return c;
  const angle = (red * near(c, -8, 32) - green * near(c, 110, 62) - blue * near(c, 232, 60)) * Math.PI / 180;
  const [r, g, b] = c;
  const [a, z] = [r - (g + b) / 2, (ROOT3 / 2) * (g - b)];
  const [x, y] = [a * Math.cos(angle) - z * Math.sin(angle), a * Math.sin(angle) + z * Math.cos(angle)];
  const out = [(2 / 3) * x, -x / 3 + y / ROOT3, -x / 3 - y / ROOT3];
  const up = light - luma(out);
  return out.map((v) => within(v + up, light));
};

// `more` dye where there is some: what a colour holds back, it holds back more of. Skin gets only
// the part `skin` of that.
const SOFT = 0.12;
const PAPER_BLACK = 0.014; // no more density than paper has, and none of a dark picture's noise
const dyes = (c, more, skin) => {
  const density = c.map((v) => -Math.log10((toLinear(v) + PAPER_BLACK) / (1 + PAPER_BLACK)));
  // About the least of the three, without a corner where another one becomes it. It is a little
  // over the least, so the brightest channel of a strong colour gains a little.
  const least = -SOFT * Math.log(density.reduce((sum, d) => sum + Math.exp(-d / SOFT), 0) / 3);
  const k = more * (1 - (1 - skin) * near(c, SKIN, 50));
  return c.map((v, i) => toCode(clamp(toLinear(v) * 10 ** (-k * (density[i] - least)))));
};

// `contrast` about `pivot`, soft at both ends; `light` moves the middle.
const paper = (v, contrast, pivot, light) => {
  if (v <= 0 || v >= 1) return clamp(v);
  const at = pivot / (1 - pivot);
  const odds = at * (v / (1 - v) / at) ** contrast * Math.exp(light);
  return odds / (1 + odds);
};

// `light`, `shadow` and `glow` tint the middle, the dark and the bright, red, green and blue;
// `black` and `white` are what those come out as.
export const film = ({ turns, dye, skin, sat, contrast, pivot, light, shadow, glow, black, white }) => (c) => {
  const y0 = luma(c);
  const dyed = dyes(turn(c.map((v) => y0 + (v - y0) * sat), turns), dye, skin);
  const y = clamp(luma(dyed));
  return dyed.map((v, i) => black[i] + (white[i] - black[i])
    * paper(v, contrast, pivot, light[i] + 4 * shadow[i] * (1 - y) ** 2 + 4 * glow[i] * y ** 2));
};
