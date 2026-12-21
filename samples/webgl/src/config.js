// Look and settings of the WebGL sample.
export const CONFIG = {
  // Scene
  backgroundColor: "#15191d",
  verticalExaggeration: 1.6,

  // Light
  sunColor: "#fff1dc",
  sunIntensity: 2.2,
  sunAzimuth: 135,          // degrees from north
  sunElevation: 35,         // degrees above the horizon
  ambientIntensity: 0.35,

  // Fog
  fogColor: "#15191d",
  fogDensity: 0.018,

  // Start camera
  camera: {
    position: [0, 42, 58],
    target: [0, 0, 0],      // the point the camera orbits
  },

  // Tracks: lines, by group (aircraft, on foot), then by kind. A level without
  // its own value uses the level above's; `lighten` derives a lighter colour.
  tracks: {
    width: 2,               // px
    opacity: 0.85,
    groups: [
      {
        id: "air",
        color: "#ff9f43",
        classes: [{ id: "fast" }, { id: "survey", lighten: 0.45, width: 1 }],
      },
      {
        id: "ground",
        color: "#48dbfb",
        classes: [{ id: "slow", opacity: 0.6 }],
      },
    ],
  },

  // Sites: points classed by kind
  sites: {
    size: 9,                // px, outline included
    fillOpacity: 1,
    outlineColor: "#111111",
    outlineWidth: 1.5,      // px
    outlineOpacity: 1,
    classes: [
      { id: "base", color: "#ee5253", size: 14 },
      { id: "outpost", color: "#feca57" },
    ],
  },

  // Labels (labels.js). Zoom here is log2(100 / the camera's distance from
  // its target): 0 is 100 units away, 1 is 50.
  labels: {
    // The sites' names, one class per site class (same ids)
    sites: {
      font: 'system-ui, -apple-system, "Segoe UI", sans-serif',   // a CSS font stack
      fontWeight: 600,          // 100–900
      fontSize: 12,             // px
      color: "#f2f2f2",
      letterSpacing: 0.2,       // px
      placement: "above",       // from the site: right, left, above, below, above-right... or center
      zoomRange: [0, 4],        // zoom levels it shows between
      gap: 3,                   // px between the site's symbol and the label
      effects: [
        { type: "halo", width: 2, color: "#15191d", opacity: 0.8, blur: 1 },
      ],
      classes: [
        { id: "base", fontSize: 13 },
        { id: "outpost", zoomRange: [0.75, 4] },
      ],
    },
  },

  // Terrain: the elevation raster, shaded on a colour ramp (heights before exaggeration)
  terrain: {
    colormap: "scm/oleron",
    reverseColormap: false,
    scale: "linear",          // linear, log, sqrt or custom
    rampMin: -6,
    rampMax: 8,
    steps: 0,                 // 0 for a smooth ramp, or a number of bands
  },

  // Readings: points shaded by value on a continuous colour ramp
  readings: {
    colormap: "cmocean/thermal",
    reverseColormap: false,
    scale: "log",             // linear, log, sqrt or custom
    rampMin: 3,
    rampMax: 300,
    size: 5,                  // px
    opacity: 0.9,             // of the fill
    outlineColor: "#111111",
    outlineWidth: 0,          // px
    outlineOpacity: 1,
  },

  // Zones: polygons classed by kind, draped on the terrain
  zones: {
    fillOpacity: 0.3,
    outlineColor: "#ffffff",
    outlineWidth: 1.5,        // px
    outlineOpacity: 0.8,
    classes: [
      { id: "permit", color: "#a29bfe" },
      { id: "closed", color: "#ff7675", fillOpacity: 0.45 },
      { id: "study", color: "#55efc4" },
    ],
  },

  // Animation
  playSpeed: 1,             // track sweeps per 10 seconds
};
