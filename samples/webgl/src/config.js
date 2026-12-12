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
    size: 9,                // px
    outlineColor: "#111111",
    classes: [
      { id: "base", color: "#ee5253", size: 14 },
      { id: "outpost", color: "#feca57" },
    ],
  },

  // Terrain: the elevation raster, shaded on a colour ramp (heights before exaggeration)
  terrain: {
    colormap: "scm/oleron",
    reverseColormap: false,
    scale: "linear",          // linear, log or sqrt
    rampMin: -6,
    rampMax: 8,
    steps: 0,                 // 0 for a smooth ramp, or a number of bands
  },

  // Readings: points shaded by value on a continuous colour ramp
  readings: {
    colormap: "cmocean/thermal",
    reverseColormap: false,
    scale: "log",             // linear, log or sqrt
    rampMin: 3,
    rampMax: 300,
    size: 5,                  // px
    opacity: 0.9,
  },

  // Animation
  playSpeed: 1,             // track sweeps per 10 seconds
};
