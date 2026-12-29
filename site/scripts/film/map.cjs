// The map the photos land on: docs/assets/film/map.json, in Web Mercator, the
// world 100000 wide. Two drawings of the same land: the world, coarse, and
// the west coast of the US, fine, for when the film goes in on it.
//   node site/scripts/film/map.cjs        (needs apps/desktop's dependencies)
const fs = require('node:fs'), path = require('node:path');
const APP = path.join(__dirname, '../../../apps/desktop/');
const need = require('node:module').createRequire(process.env.APP_MODULES || APP + 'package.json');
const topo = need('topojson-client');
const SIZE = 100000, NEAR = [-134, 26, -104, 46]; // west, south, east, north
const X = (lon) => (lon + 180) / 360 * SIZE;
const Y = (lat) => (.5 - Math.log(Math.tan(Math.PI / 4 + Math.max(-84, Math.min(84, lat)) * Math.PI / 360)) / (2 * Math.PI)) * SIZE;

// Douglas–Peucker, in map units.
const thin = (pts, eps) => {
  const keep = new Uint8Array(pts.length), stack = [[0, pts.length - 1]];
  keep[0] = keep[pts.length - 1] = 1;
  while (stack.length) {
    const [a, b] = stack.pop(), [ax, ay] = pts[a], [bx, by] = pts[b], len = Math.hypot(bx - ax, by - ay) || 1e-9;
    let far = eps, at = 0;
    for (let i = a + 1; i < b; i += 1) {
      const d = len < 1e-6 ? Math.hypot(pts[i][0] - ax, pts[i][1] - ay) : Math.abs((bx - ax) * (ay - pts[i][1]) - (ax - pts[i][0]) * (by - ay)) / len;
      if (d > far) { far = d; at = i; }
    }
    if (at) { keep[at] = 1; stack.push([a, at], [at, b]); }
  }
  return pts.filter((_, i) => keep[i]);
};
// A ring thinned from two far points, so a closed one doesn't fall flat.
const ring = (pts, eps) => { const h = pts.length >> 1; return [...thin(pts.slice(0, h + 1), eps), ...thin(pts.slice(h), eps).slice(1)]; };
const area = (pts) => Math.abs(pts.reduce((s, [x, y], i) => { const [u, v] = pts[(i + 1) % pts.length]; return s + x * v - u * y; }, 0)) / 2;
// Sutherland–Hodgman, against the box.
const clip = (pts, [w, s, e, n]) => {
  const sides = [[(p) => p[0] >= w, 0, w], [(p) => p[0] <= e, 0, e], [(p) => p[1] >= s, 1, s], [(p) => p[1] <= n, 1, n]];
  for (const [inside, axis, at] of sides) {
    const out = [];
    pts.forEach((p, i) => {
      const q = pts[(i + pts.length - 1) % pts.length], cut = () => { const t = (at - q[axis]) / (p[axis] - q[axis]); return [q[0] + (p[0] - q[0]) * t, q[1] + (p[1] - q[1]) * t]; };
      if (inside(p)) { if (!inside(q)) out.push(cut()); out.push(p); } else if (inside(q)) out.push(cut());
    });
    pts = out;
    if (!pts.length) break;
  }
  return pts;
};
const rings = (geo) => (geo.features || [geo]).flatMap(({ geometry: g }) => (g.type === 'Polygon' ? g.coordinates : g.type === 'MultiPolygon' ? g.coordinates.flat() : []));
const flat = (pts, d) => pts.map(([x, y]) => [+x.toFixed(d), +y.toFixed(d)]).flat();

const atlas = (name) => JSON.parse(fs.readFileSync(need.resolve(`world-atlas/${name}.json`)));
const w50 = atlas('land-50m'), w10 = atlas('land-10m');
const project = (pts) => pts.map(([lon, lat]) => [X(lon), Y(lat)]);
// Land over the 180° line comes as one ring that jumps from one edge to the
// other: follow it past the edge instead, and draw it once more on the far side.
const unroll = (pts) => { let turn = 0; return pts.map(([lon, lat], i) => { if (i) { const d = lon - pts[i - 1][0]; if (d > 180) turn -= 360; if (d < -180) turn += 360; } return [lon + turn, lat]; }); };
const both = (pts) => { const r = unroll(pts), lons = r.map((p) => p[0]), shift = (by) => r.map(([lon, lat]) => [lon + by, lat]); return [r, ...(Math.max(...lons) > 180 ? [shift(-360)] : []), ...(Math.min(...lons) < -180 ? [shift(360)] : [])]; };
const world = rings(topo.feature(w50, w50.objects.land)).filter((r) => r.some(([, lat]) => lat > -58)).flatMap(both)
  .map((r) => ring(project(r), 30)).filter((r) => r.length > 3 && area(r) > 4000).map((r) => flat(r, 0));
const near = rings(topo.feature(w10, w10.objects.land)).map((r) => clip(r, NEAR)).filter((r) => r.length > 3)
  .map((r) => ring(project(r), 2.6)).filter((r) => r.length > 3 && area(r) > 12).map((r) => flat(r, 0));
const st = JSON.parse(fs.readFileSync(APP + 'src/data/maps/admin1-lines-10m.topo.json'));
const lines = topo.feature(st, st.objects.lines).features.flatMap(({ geometry: g }) => (g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : []))
  .filter((l) => l.every(([lon, lat]) => lon > NEAR[0] && lon < NEAR[2] && lat > NEAR[1] && lat < NEAR[3]))
  .map((l) => flat(thin(project(l), 3), 0));
const out = path.join(__dirname, '../../../docs/assets/film/map.json');
fs.writeFileSync(out, JSON.stringify({ size: SIZE, box: [X(NEAR[0]), Y(NEAR[3]), X(NEAR[2]), Y(NEAR[1])].map(Math.round), world, near, lines }));
console.log(world.length, near.length, lines.length, `${Math.round(fs.statSync(out).size / 1024)} KB`);
