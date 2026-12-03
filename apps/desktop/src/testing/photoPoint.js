// Where a point of the content (px, from its top-left) is on the photo, as
// fractions of it: what the matrices have to agree with, and so worked out by
// hand from the editor's state, not from them. The crop box is undone first
// (the photo turned under it by freeAngle about the box's middle), then the
// quarter turns clockwise, then the flips, which are the photo's own axes.
export function photoPoint(x, y, { s1, quarterTurns = 0, flipX = false, flipY = false, freeAngle = 0, normalizedCrop: crop }) {
  const sideways = quarterTurns % 2 === 1;
  const W2 = sideways ? s1.h : s1.w;
  const H2 = sideways ? s1.w : s1.h;
  const back = (-freeAngle * Math.PI) / 180;
  const dx = x - (crop.width * W2) / 2;
  const dy = y - (crop.height * H2) / 2;
  let u = (crop.x + crop.width / 2) * W2 + dx * Math.cos(back) - dy * Math.sin(back) - W2 / 2;
  let v = (crop.y + crop.height / 2) * H2 + dx * Math.sin(back) + dy * Math.cos(back) - H2 / 2;
  for (let i = 0; i < quarterTurns; i += 1) [u, v] = [v, -u];
  if (flipX) u = -u;
  if (flipY) v = -v;
  return [u / s1.w + 0.5, v / s1.h + 0.5];
}
