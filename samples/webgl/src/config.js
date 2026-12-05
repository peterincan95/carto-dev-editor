// Look and settings of the WebGL sample.
export const CONFIG = {
  // Scene
  backgroundColor: "#15191d",
  terrainColor: "#5d6a72",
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

  // Animation
  playSpeed: 1,             // track sweeps per 10 seconds
};
