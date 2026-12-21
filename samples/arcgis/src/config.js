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

  // Labels (labels.js), drawn by ArcGIS: regular or bold, one halo without
  // blur, and on the 2D map only the fonts ArcGIS has (the nearest is used).
  labels: {
    // The places' names, one class per group of places (same ids)
    places: {
      font: '"Noto Sans", system-ui, sans-serif',   // a CSS font stack
      fontWeight: 400,      // 400 regular or 700 bold
      fontSize: 11,         // px
      color: "#2b2b2b",
      placement: "right",   // from the place: right, left, above, below, above-right... or center
      zoomRange: [12, 22],  // zoom levels it shows between
      effects: [
        { type: "halo", width: 1.5, color: "#ffffff", opacity: 0.9 },
      ],
      classes: [
        { id: "alpha" },
        { id: "beta", fontWeight: 700 },
        { id: "gamma", zoomRange: [13, 22] },
      ],
    },
  },

  // Zones: a grid of cells shaded by canopy cover (class breaks, in %)
  zones: {
    opacity: 0.45,
    outlineColor: "#ffffff",
    outlineWidth: 0.5,    // px
    classes: [
      { min: 0, max: 25, color: "#f1eef6" },
      { min: 25, max: 50, color: "#bdc9e1" },
      { min: 50, max: 75, color: "#74a9cf" },
      { min: 75, max: 100, color: "#0570b0" },
    ],
  },

  // Districts: polygons classed by kind
  districts: {
    fillOpacity: 0.3,
    outlineColor: "#2b2b2b",
    outlineWidth: 1,      // px
    outlineOpacity: 0.8,
    classes: [
      { id: "d1", color: "#e9c46a" },
      { id: "d2", color: "#8d99ae" },
      { id: "d3", color: "#52b788", fillOpacity: 0.4 },
    ],
  },

  // Parcels: points shaded by value on a continuous colour ramp
  parcels: {
    colormap: "scm/lipari",
    reverseColormap: false,
    scale: "log",         // linear, log, sqrt or custom
    rampMin: 60000,       // $: values below take the low end's colour
    rampMax: 3000000,     // $
    size: 5,              // px
    opacity: 0.85,
    outlineColor: "#ffffff",
    outlineWidth: 0.25,   // px
  },

  // Elevation: a raster grid shaded on a colour ramp
  elevation: {
    colormap: "scm/devon",
    reverseColormap: false,
    scale: "linear",      // linear, log, sqrt or custom
    rampMin: 0,           // m
    rampMax: 1100,        // m
    steps: 0,             // 0 for a smooth ramp, or a number of bands
    opacity: 1,
  },

  // 3D scene (scene.html)
  scene: {
    basemap: "topo-vector",
    camera: { position: [-122.68, 45.33, 9000], heading: 10, tilt: 70 },
    pointHeight: 120,                 // metres above the ground

    // Lighting
    lighting: "sun",                  // sun or virtual
    date: "2026-06-21T19:00:00Z",     // sun position
    shadows: true,

    // Atmosphere
    atmosphere: true,
    weather: "sunny",                 // sunny, cloudy, rainy, snowy or foggy
    cloudCover: 0.3,                  // 0–1, for cloudy, rainy and snowy weather
  },
};
