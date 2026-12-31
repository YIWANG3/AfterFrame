// A printer's ICC profile, made here: real ones belong to their makers. Paper
// of L* 94, a little warm, ink of L* 16, and colours duller than a screen's.
// tests/test_proofing.py makes the same kind for the sidecar's unit tests.

const s15 = (values) => { const out = Buffer.alloc(values.length * 4); values.forEach((v, i) => out.writeInt32BE(Math.round(v * 65536), i * 4)); return out; };
const u16 = (values) => { const out = Buffer.alloc(values.length * 2); values.forEach((v, i) => out.writeUInt16BE(v, i * 2)); return out; };
const u32 = (value) => { const out = Buffer.alloc(4); out.writeUInt32BE(value); return out; };
const D50 = [0.9642, 1, 0.8249];
const PAPER = [94, 1, 6], INK_L = 16;

function table(points) {
  const straight = [0, 65535, 0, 65535, 0, 65535];
  return Buffer.concat([Buffer.from("mft2\0\0\0\0"), Buffer.from([3, 3, 2, 0]), s15([1, 0, 0, 0, 1, 0, 0, 0, 1]), u16([2, 2, ...straight, ...points.flat(), ...straight])]);
}

/** device: "prtr", or "mntr" for a screen's. space: "RGB " or "GRAY". */
function printerProfile(name, { device = "prtr", space = "RGB " } = {}) {
  const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [(i >> 2) & 1, (i >> 1) & 1, i & 1]);
  const toLab = corners.map(([r, g, b]) => {
    const light = 0.25 * r + 0.6 * g + 0.15 * b;
    return [(INK_L + (PAPER[0] - INK_L) * light) * 652.8, (40 * (r - g) + PAPER[1] * light + 128) * 256, (40 * (g - b) + PAPER[2] * light + 128) * 256].map(Math.round);
  });
  const toInk = corners.map(([l]) => [l * 65535, l * 65535, l * 65535]);
  const described = Buffer.from(`${name}\0`, "ascii");
  const tags = [
    ["desc", Buffer.concat([Buffer.from("desc\0\0\0\0"), u32(described.length), described, Buffer.alloc(78)])],
    ["cprt", Buffer.from("text\0\0\0\0none\0")],
    ["wtpt", Buffer.concat([Buffer.from("XYZ \0\0\0\0"), s15(D50.map((v) => v * 0.85))])],
    ["A2B0", table(toLab)], ["A2B1", table(toLab)], ["B2A0", table(toInk)], ["B2A1", table(toInk)],
  ].map(([tag, body]) => [tag, Buffer.concat([body, Buffer.alloc((4 - (body.length % 4)) % 4)])]);
  let offset = 132 + 12 * tags.length;
  const index = tags.map(([tag, body]) => {
    const row = Buffer.concat([Buffer.from(tag), u32(offset), u32(body.length)]);
    offset += body.length;
    return row;
  });
  return Buffer.concat([
    u32(offset), Buffer.from("none"), u32(0x02100000), Buffer.from(`${device}${space}Lab `), Buffer.alloc(12), Buffer.from("acsp"),
    Buffer.alloc(28), s15(D50), Buffer.alloc(48), u32(tags.length), ...index, ...tags.map(([, body]) => body),
  ]);
}

module.exports = { printerProfile };
