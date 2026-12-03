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
