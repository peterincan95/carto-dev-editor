// All copy for the ArcGIS sample. The data is made up.
export const STRINGS = {
  pageTitle: "Portland Places · Map",
  header: {
    title: "Portland Places",
    subtitle: "Parks, transit and services against tree canopy cover",
  },
  intro: "Where the city's parks, transit stops and public services sit, shown over a grid of tree canopy cover. Use it to see which neighbourhoods have shade, a bus or train nearby, and somewhere to go.",
  legend: {
    heading: "Legend",
    pointsHeading: "Places",
    zonesHeading: "Tree canopy cover",
    groups: {
      alpha: "Parks",
      beta: "Transit",
      gamma: "Services",
    },
    classes: {
      a1: "Trailheads",
      a2: "Picnic areas",
      a3: "Viewpoints",
      b1: "Rail stops",
      b2: "Bus hubs",
      g1: "Libraries",
      g2: "Clinics",
      g3: "Markets",
    },
    // A canopy class's label, from its range: the first, the middle ones, the last
    zoneRange: { first: "Under {max}%", middle: "{min}–{max}%", last: "{min}% and over" },
    parcelsHeading: "Parcel value",
    elevationHeading: "Elevation",
    districtsHeading: "Zoning districts",
    districts: { d1: "Residential", d2: "Industrial", d3: "Open space" },
    labelsHeading: "Place names",
  },
  // A place's name on the map, from its class
  placeName: "{kind} {n}",
  notice: "Sample data only: these places and canopy figures are made up for testing.",
  controls: {
    reset: "Reset view",
    resetLabel: "Return the map to its starting view",
    toggleZones: "Show canopy cover",
    toggleParcels: "Show parcel values",
    toggleElevation: "Show elevation",
    toggleDistricts: "Show zoning districts",
  },
  errors: {
    load: "The map couldn't load. Check your connection and reload the page.",
  },
  footer: "Basemap © Esri and contributors · Sample data",
  nav: {
    toScene: "3D view",
    toMap: "2D map",
  },
  // Placeholders: lorem ipsum until the copy is written
  tips: [
    "Lorem ipsum dolor sit amet, consectetur adipiscing elit.",
    "Sed do eiusmod tempor incididunt ut labore.",
    "Ut enim ad minim veniam, quis nostrud.",
  ],
  scene: {
    pageTitle: "Lorem ipsum dolor · 3D",
    subtitle: "Lorem ipsum dolor sit amet, consectetur adipiscing elit",
  },
};
