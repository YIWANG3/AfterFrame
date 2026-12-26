// The crop of a photo's geometry, { cx, cy, w, h }, of the box it is by its corner, both in
// fractions of the photo.
export const cropOfBox = ({ x, y, width, height }) => ({ cx: x + width / 2, cy: y + height / 2, w: width, h: height });
