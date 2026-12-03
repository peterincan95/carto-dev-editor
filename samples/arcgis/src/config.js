// Look and settings of the ArcGIS sample.
export const CONFIG = {
  // Map
  basemap: "gray-vector",
  center: [-122.62, 45.52],
  zoom: 10,

  // Points: classed by group, then by class within the group (a two-level hierarchy).
  // A class without its own colour uses its group's, lightened by `lighten` (-1–1).
  points: {
    size: 8,              // px
    outlineColor: "#ffffff",
    outlineWidth: 0.75,   // px
    opacity: 0.9,
    groups: [
      { id: "alpha", color: "#c43c52", classes: [{ id: "a1" }, { id: "a2", lighten: 0.3 }, { id: "a3", lighten: 0.55 }] },
      { id: "beta", color: "#2f6fb0", classes: [{ id: "b1" }, { id: "b2", lighten: 0.4 }] },
      { id: "gamma", color: "#3c8f5a", classes: [{ id: "g1" }, { id: "g2", lighten: 0.3, size: 10 }, { id: "g3", color: "#a07a1f" }] },
    ],
  },

  // Zones: a grid of cells shaded by value (class breaks)
  zoneBreaks: [0, 25, 50, 75, 100],
  zoneColors: ["#f1eef6", "#bdc9e1", "#74a9cf", "#0570b0"],
  zoneOpacity: 0.45,
  zoneOutlineColor: "#ffffff",
  zoneOutlineWidth: 0.5,

  // 3D scene (scene.html)
  scene: {
    basemap: "topo-vector",
    camera: { position: [-122.68, 45.33, 9000], heading: 10, tilt: 70 },
    lighting: "sun",                  // sun or virtual
    date: "2026-06-21T19:00:00Z",     // sun position
    shadows: true,
    atmosphere: true,
    weather: "sunny",                 // sunny, cloudy, rainy, snowy or foggy
    cloudCover: 0.3,                  // 0–1, for cloudy, rainy and snowy weather
    pointHeight: 120,                 // metres above the ground
  },
};
