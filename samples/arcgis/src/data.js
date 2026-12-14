// Made-up data around a centre point, the same every load (seeded random).
function random(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function makePoints([lon, lat], groups, count = 320) {
  const rand = random(7);
  const classes = groups.flatMap((g) => g.classes.map((c) => ({ group: g.id, cls: c.id })));
  return Array.from({ length: count }, (_, i) => {
    const { group, cls } = classes[Math.floor(rand() * classes.length)];
    const r = Math.sqrt(rand()) * 0.32, a = rand() * Math.PI * 2;
    return {
      geometry: { type: "point", longitude: lon + Math.cos(a) * r * 1.4, latitude: lat + Math.sin(a) * r, spatialReference: { wkid: 4326 } },
      attributes: { oid: i + 1, group, cls },
    };
  });
}

export function makeZones([lon, lat], n = 8, size = 0.09) {
  const rand = random(11);
  const out = [];
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const x = lon + (i - n / 2) * size * 1.4, y = lat + (j - n / 2) * size;
      const ring = [[x, y], [x, y + size], [x + size * 1.4, y + size], [x + size * 1.4, y], [x, y]];
      out.push({
        geometry: { type: "polygon", rings: [ring], spatialReference: { wkid: 4326 } },
        attributes: { oid: out.length + 1, value: Math.round(rand() * 100) },
      });
    }
  }
  return out;
}

// A normal deviate from two uniform ones (Box–Muller)
const normal = (rand) => Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());

/**
 * Parcels: points with a value ($), skewed like property values (lognormal,
 * a few very high), and higher towards the centre.
 */
export function makeParcels([lon, lat], count = 2400) {
  const rand = random(23);
  return Array.from({ length: count }, (_, i) => {
    const r = Math.sqrt(rand()) * 0.34, a = rand() * Math.PI * 2;
    const centrality = 1 - r / 0.34;
    const value = Math.round(10 ** (5.15 + 0.9 * centrality + 0.38 * normal(rand)) / 100) * 100;
    return {
      geometry: { type: "point", longitude: lon + Math.cos(a) * r * 1.4, latitude: lat + Math.sin(a) * r, spatialReference: { wkid: 4326 } },
      attributes: { oid: i + 1, value },
    };
  });
}

/**
 * Elevation: a raster grid of heights (m), cols × rows cells over an extent
 * around the centre, row 0 at the top. Ridges to the west, a valley through
 * the middle, rising to the east.
 */
export function makeElevation([lon, lat], cols = 240, rows = 170) {
  const w = 0.95, hgt = 0.48;
  const extent = { xmin: lon - w / 2, xmax: lon + w / 2, ymin: lat - hgt / 2, ymax: lat + hgt / 2 };
  const values = new Float32Array(cols * rows);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const x = i / (cols - 1), y = 1 - j / (rows - 1);
      const valley = Math.exp(-(((x - 0.5) + 0.25 * Math.sin(y * 5)) ** 2) / 0.012);
      const ridge = 420 * Math.exp(-((x - 0.18) ** 2) / 0.006) * (0.7 + 0.3 * Math.sin(y * 9));
      const east = 650 * x ** 2.2;
      const bumps = 60 * Math.sin(x * 31 + y * 7) * Math.cos(y * 23 - x * 5) + 35 * Math.sin(x * 71) * Math.sin(y * 59);
      values[j * cols + i] = Math.max(0, 140 + ridge + east + bumps - 150 * valley);
    }
  }
  return { cols, rows, extent, values };
}

/** Districts: irregular polygons around the centre, each with a kind */
export function makeDistricts([lon, lat], kinds, count = 10) {
  const rand = random(31);
  return Array.from({ length: count }, (_, i) => {
    const a0 = rand() * Math.PI * 2, d = 0.06 + rand() * 0.22;
    const cx = lon + Math.cos(a0) * d * 1.4, cy = lat + Math.sin(a0) * d;
    const r = 0.025 + rand() * 0.03, n = 16;
    const ring = Array.from({ length: n }, (_, k) => {
      const a = -(k / n) * Math.PI * 2, rr = r * (0.7 + rand() * 0.45);   // clockwise: an outer ring
      return [cx + Math.cos(a) * rr * 1.4, cy + Math.sin(a) * rr];
    });
    ring.push(ring[0]);
    return {
      geometry: { type: "polygon", rings: [ring], spatialReference: { wkid: 4326 } },
      attributes: { oid: i + 1, kind: kinds[i % kinds.length] },
    };
  });
}
