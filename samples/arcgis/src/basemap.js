// A basemap in config is a well-known id ("gray-vector") or a basemap's
// portal item ID (32 hex characters).
import Basemap from "@arcgis/core/Basemap.js";

const isItemId = (v) => /^[0-9a-f]{32}$/i.test(v);

/** What to give a map's basemap for a config value */
export const basemapOf = (value) => (isItemId(value) ? new Basemap({ portalItem: { id: value } }) : value);

/** Whether the map already shows that basemap */
export const showsBasemap = (basemap, value) => !!basemap && (basemap.id === value || basemap.portalItem?.id === value);
