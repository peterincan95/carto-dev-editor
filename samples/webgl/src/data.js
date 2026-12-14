// Made-up terrain, tracks and sites, the same every load (seeded random).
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

/** Terrain height (before exaggeration) at x, z. */
export function heightAt(x, z) {
  return 2.2 * Math.sin(x * 0.09) * Math.cos(z * 0.07)
    + 1.4 * Math.sin(x * 0.21 + z * 0.13)
    + 0.6 * Math.cos(z * 0.33 - x * 0.05)
    + 3 * Math.exp(-((x - 12) ** 2 + (z + 8) ** 2) / 120);
}

export function makeTracks(classes, count = 36) {
  const rand = random(3);
  return Array.from({ length: count }, (_, i) => {
    const cls = classes[i % classes.length];
    let x = (rand() - 0.5) * 70, z = (rand() - 0.5) * 70;
    let heading = rand() * Math.PI * 2;
    const step = cls === "fast" ? 1.6 : 0.9;
    const points = [[x, z]];
    for (let k = 0; k < 40; k++) {
      heading += (rand() - 0.5) * 0.5;
      x = Math.max(-44, Math.min(44, x + Math.cos(heading) * step));
      z = Math.max(-44, Math.min(44, z + Math.sin(heading) * step));
      points.push([x, z]);
    }
    return { cls, points };
  });
}

export function makeSites(classes, count = 28) {
  const rand = random(5);
  return Array.from({ length: count }, (_, i) => {
    const p = [(rand() - 0.5) * 80, (rand() - 0.5) * 80];
    p.cls = i < 5 ? classes[0] : classes[1];
    return p;
  });
}

// A normal deviate from two uniform ones (Box–Muller)
const normal = (rand) => Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());

/**
 * Sensor readings: points with a value, skewed (lognormal, a few very high)
 * and higher on the high ground.
 */
export function makeReadings(count = 700) {
  const rand = random(17);
  return Array.from({ length: count }, () => {
    const x = (rand() - 0.5) * 84, z = (rand() - 0.5) * 84;
    const value = 10 ** (1.2 + 0.16 * heightAt(x, z) + 0.35 * normal(rand));
    return { x, z, value: Math.round(value * 10) / 10 };
  });
}

/** Zones: irregular polygons (rings of [x, z]), each with a class */
export function makeZones(classes, count = 9) {
  const rand = random(29);
  return Array.from({ length: count }, (_, i) => {
    const cx = (rand() - 0.5) * 66, cz = (rand() - 0.5) * 66;
    const r = 5 + rand() * 6, n = 14;
    const ring = Array.from({ length: n }, (_, k) => {
      const a = (k / n) * Math.PI * 2, rr = r * (0.7 + rand() * 0.45);
      return [cx + Math.cos(a) * rr, cz + Math.sin(a) * rr];
    });
    return { cls: classes[i % classes.length], ring };
  });
}
