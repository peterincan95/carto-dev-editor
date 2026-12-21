// Look and settings of the world sample: Natural Earth 10m data on an Equal
// Earth projection. Each layer's look is in its own object (Symbology).
export const CONFIG = {
  // Page
  backgroundColor: "#11161b",     // outside the globe
  oceanColor: "#a9bfcc",
  outlineColor: "#5d6f7b",        // the globe's edge
  outlineWidth: 1,                // px

  // Start view
  view: {
    longitude: 10,                // degrees, -180 to 180
    latitude: 12,                 // degrees, -85 to 85
    zoom: 0,                      // 0–10, 0 = the whole world fits
  },

  // Navigation
  navigation: {
    maxZoom: 9,                   // 2–12
    zoomSpeed: 1,                 // 0.2–3
    margin: 24,                   // px, space round the world at zoom 0
  },

  // Shaded relief (Natural Earth SR_HR_UD), tiled
  relief: {
    opacity: 1,
    blend: "multiply",            // multiply or normal: how it meets the ocean below
    brightness: 0.12,             // -1–1
    contrast: 1,                  // 0–3
    // Shadows to highlights: a ramp id or gradient stops (ramp.js)
    colormap: [[0, "#2b2f38"], [1, "#ffffff"]],
    reverseColormap: false,
    sharpness: 1,                 // 0.5–2, finer tiles than the screen needs (above 1) or coarser
  },

  // Land (Natural Earth's land polygons), under the relief, so the land isn't ocean-coloured
  land: {
    blend: "normal",              // multiply or normal: how the fill meets the ocean
    color: "#ece5d3",
    fillOpacity: 1,
    classes: [
      { id: "land" },
    ],
  },

  // Graticule: meridians and parallels every 15°, under the countries
  graticule: {
    color: "#ffffff",
    width: 0.6,                   // px
    opacity: 0.5,
    symbol: {
      layers: [{ type: "stroke", color: "#ffffff", width: 0.6, opacity: 0.5, classColor: true }],
      effects: [{ type: "wave", period: 60, amplitude: 2, seed: 3, shape: "random" }],
    },
    classes: [
      { id: "meridians" },
      { id: "parallels" },
    ],
  },

  // Countries: fills by Natural Earth's MAPCOLOR7, so neighbours differ, and the coastline
  countries: {
    blend: "multiply",            // multiply or normal: how the fills meet the relief
    fillOpacity: 0.85,
    // A soft band of each country's colour inside its border, the rest paler
    symbol: {
      layers: [{ type: "fill", color: "#888888", opacity: 0.9, classColor: true }],
      effects: [{ type: "donut", width: 7, softness: 0.8, interior: 0.3 }],
    },
    outlineColor: "#3d5566",      // the coastline
    outlineWidth: 0.8,            // px
    outlineOpacity: 0.9,
    classes: [
      { id: "c1", color: "#e6d3a8" },
      { id: "c2", color: "#c7dba7" },
      { id: "c3", color: "#ecc19d" },
      { id: "c4", color: "#bcd3d6" },
      { id: "c5", color: "#dcc3d8" },
      { id: "c6", color: "#efe0a0" },
      { id: "c7", color: "#cbbca2" },
    ],
  },

  // States and provinces (admin-1 boundaries)
  states: {
    color: "#6f6a78",
    width: 0.6,                   // px
    opacity: 0.7,
    minZoom: 1.5,                 // 0–10, the zoom they start to show at
    classes: [
      { id: "boundary" },
      { id: "statistical", opacity: 0.4 },
    ],
  },

  // Country borders on land
  borders: {
    color: "#4a3f52",
    width: 1.2,                   // px
    opacity: 0.9,
    minZoom: 0,                   // 0–10
    classes: [
      { id: "international" },
      { id: "disputed", color: "#8a5a6a", width: 1 },
      { id: "limit", width: 0.8, opacity: 0.6 },
    ],
  },

  // Roads: Natural Earth ranks them 3 (main) to 10 (minor); more show as the map zooms in
  roads: {
    color: "#b4513d",
    width: 0.8,                   // px
    opacity: 0.85,
    minZoom: 1,                   // 0–10
    rankAtMinZoom: 4,             // 3–10, the most minor rank shown at minZoom
    ranksPerZoom: 1.5,            // 0–4, ranks added per zoom level
    classes: [
      { id: "major", width: 1.2 },
      { id: "secondary" },
      { id: "road", width: 0.6, opacity: 0.6 },
      { id: "ferry", color: "#3f6f8f", opacity: 0.7 },
    ],
  },

  // Cities and towns: sized by population, more show as the map zooms in
  cities: {
    size: 3.5,                    // px, outline included
    fillOpacity: 1,
    outlineColor: "#ffffff",
    outlineWidth: 1,              // px
    outlineOpacity: 0.9,
    populationScaling: 0.6,       // 0–1, how much population changes the size
    minZoom: 0,                   // 0–10
    rankAtMinZoom: 1,             // 0–10, the most minor rank shown at minZoom (0 = largest places)
    ranksPerZoom: 1.2,            // 0–4
    classes: [
      { id: "capital", color: "#c0392b", size: 5 },
      { id: "admin1", color: "#4a4a55" },
      { id: "place", color: "#6b6b75", size: 3 },
    ],
  },
};
