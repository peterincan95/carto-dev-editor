// Copied from carto-dev-editor (src/shared/symbol.js). Layered symbols: a small format kept in an app's config, drawn by ArcGIS as
// CIM symbols (toCIM) and shown anywhere as SVG (toSVG). No dependencies, so
// apps copy this file (like resolve.js) and builds never need the editor.
//
//   symbol: {
//     layers: [                                     top first (drawn last)
//       { icon: "pinhead/house", size: 9, fill: "#ffffff" },
//       { icon: "shape/circle", size: 18, fill: "#2f6fb0", stroke: "#ffffff", strokeWidth: 1, classColor: "fill" },
//     ],
//   }
//
// A point symbol's layers are markers: an icon (a built-in shape, or one from
// the app's icons module: "pinhead/house", "calcite/park", "custom/my-logo"),
// with size, offsetX, offsetY (px, up is +), rotation (degrees, anticlockwise),
// fill, fillOpacity, stroke, strokeWidth, strokeOpacity and enabled.
// Line and polygon symbols have stroke layers ({ type: "stroke", color, width,
// opacity, dash: [on, off, ...], cap }) and, for polygons, fill layers
// ({ type: "fill", color, opacity, hatch: { angle, spacing, width } }).
//
// classColor says which part of a layer takes the class's colour: "fill",
// "stroke" or "both" on a marker, true on a stroke or fill layer. Any number of
// layers can. The renderer passes each class's colour, size and opacity:
//
//   symbol: toCIM(cfg.symbol, { color: "#c43c52", size: 12, opacity: 0.9, icons: ICONS })
//
// size scales the whole symbol so its largest marker is that size.
//
// WebGL and other canvas drawing: drawMarkers() paints a point symbol into a
// 2D canvas (e.g. a sprite for gl.POINTS), fillPolygon() paints a polygon
// symbol's fills and hatches, and strokeLayers() lists the strokes to draw as
// lines, bottom first.

/** Built-in shapes, in a 16 x 16 box */
export const SHAPES = {
  circle: "M8 0.5A7.5 7.5 0 1 1 8 15.5A7.5 7.5 0 1 1 8 0.5Z",
  square: "M1 1H15V15H1Z",
  "rounded-square": "M4 1H12A3 3 0 0 1 15 4V12A3 3 0 0 1 12 15H4A3 3 0 0 1 1 12V4A3 3 0 0 1 4 1Z",
  diamond: "M8 0.5L15.5 8L8 15.5L0.5 8Z",
  triangle: "M8 1L15.5 14.5H0.5Z",
  hexagon: "M4.25 1.5H11.75L15.5 8L11.75 14.5H4.25L0.5 8Z",
  star: "M8 0.5L10.2 5.6L15.6 6L11.5 9.6L12.8 15L8 12.1L3.2 15L4.5 9.6L0.4 6L5.8 5.6Z",
  pin: "M8 0.5C4.4 0.5 2 3.1 2 6.2C2 10.4 8 15.5 8 15.5C8 15.5 14 10.4 14 6.2C14 3.1 11.6 0.5 8 0.5Z",
  cross: "M5.5 0.5H10.5V5.5H15.5V10.5H10.5V15.5H5.5V10.5H0.5V5.5H5.5Z",
};
const SHAPE_BOX = [0, 0, 16, 16];

/** An icon's path and box: a built-in shape ("shape/circle") or one from the icons module */
export function iconOf(id, icons = {}) {
  if (typeof id === "string" && id.startsWith("shape/") && SHAPES[id.slice(6)]) return { d: SHAPES[id.slice(6)], box: SHAPE_BOX };
  const ic = icons[id];
  return ic ? { d: ic.d, box: ic.box ?? [0, 0, 16, 16], rule: ic.rule } : null;
}

// ---------------------------------------------------------------- paths

/**
 * An SVG path's outlines as closed rings of [x, y] (curves and arcs cut into
 * short straight pieces). Coordinates as in the path (y down).
 */
export function pathToRings(d, steps = 10) {
  const toks = String(d).match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) ?? [];
  const rings = [];
  let ring = null, i = 0, cmd = "", x = 0, y = 0, sx = 0, sy = 0, cx = 0, cy = 0, prev = "";
  const num = () => parseFloat(toks[i++]);
  const isNum = () => i < toks.length && !/^[a-zA-Z]$/.test(toks[i]);
  const close = () => { if (ring && ring.length > 2) rings.push(ring); ring = null; };
  const to = (nx, ny) => { if (!ring) ring = [[x, y]]; ring.push([nx, ny]); x = nx; y = ny; };
  const cubic = (x1, y1, x2, y2, ex, ey) => {
    const x0 = x, y0 = y;
    for (let s = 1; s <= steps; s++) {
      const t = s / steps, u = 1 - t;
      to(u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * ex, u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * ey);
    }
    cx = x2; cy = y2;
  };
  const quad = (x1, y1, ex, ey) => {
    const x0 = x, y0 = y;
    for (let s = 1; s <= steps; s++) {
      const t = s / steps, u = 1 - t;
      to(u * u * x0 + 2 * u * t * x1 + t * t * ex, u * u * y0 + 2 * u * t * y1 + t * t * ey);
    }
    cx = x1; cy = y1;
  };
  // Endpoint arc to centre form (SVG spec, F.6.5), then cut into pieces
  const arc = (rx, ry, phi, large, sweep, ex, ey) => {
    if (!rx || !ry) { to(ex, ey); return; }
    rx = Math.abs(rx); ry = Math.abs(ry);
    const p = (phi * Math.PI) / 180, cos = Math.cos(p), sin = Math.sin(p);
    const dx = (x - ex) / 2, dy = (y - ey) / 2;
    const x1 = cos * dx + sin * dy, y1 = -sin * dx + cos * dy;
    const l = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
    if (l > 1) { rx *= Math.sqrt(l); ry *= Math.sqrt(l); }
    const sq = Math.max(0, (rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1) / (rx * rx * y1 * y1 + ry * ry * x1 * x1));
    const k = (large === sweep ? -1 : 1) * Math.sqrt(sq);
    const ccx = (k * rx * y1) / ry, ccy = (-k * ry * x1) / rx;
    const mx = cos * ccx - sin * ccy + (x + ex) / 2, my = sin * ccx + cos * ccy + (y + ey) / 2;
    const ang = (ux, uy, vx, vy) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    const t1 = ang(1, 0, (x1 - ccx) / rx, (y1 - ccy) / ry);
    let dt = ang((x1 - ccx) / rx, (y1 - ccy) / ry, (-x1 - ccx) / rx, (-y1 - ccy) / ry);
    if (!sweep && dt > 0) dt -= 2 * Math.PI;
    if (sweep && dt < 0) dt += 2 * Math.PI;
    const n = Math.max(2, Math.ceil((Math.abs(dt) / (Math.PI / 2)) * steps));
    for (let s = 1; s <= n; s++) {
      const t = t1 + (dt * s) / n;
      if (s === n) to(ex, ey);
      else to(mx + rx * Math.cos(t) * cos - ry * Math.sin(t) * sin, my + rx * Math.cos(t) * sin + ry * Math.sin(t) * cos);
    }
  };
  while (i < toks.length) {
    if (/^[a-zA-Z]$/.test(toks[i])) cmd = toks[i++];
    const rel = cmd === cmd.toLowerCase(), C = cmd.toUpperCase();
    const ox = rel ? x : 0, oy = rel ? y : 0;
    if (C === "Z") { close(); x = sx; y = sy; prev = C; continue; }
    if (!isNum()) { i++; continue; }   // a stray token
    if (C === "M") {
      close();
      x = num() + ox; y = num() + oy; sx = x; sy = y;
      ring = [[x, y]];
      cmd = rel ? "l" : "L";
    } else if (C === "L") to(num() + ox, num() + oy);
    else if (C === "H") to(num() + ox, y);
    else if (C === "V") to(x, num() + oy);
    else if (C === "C") cubic(num() + ox, num() + oy, num() + ox, num() + oy, num() + ox, num() + oy);
    else if (C === "S") {
      const [rx1, ry1] = prev === "C" || prev === "S" ? [2 * x - cx, 2 * y - cy] : [x, y];
      cubic(rx1, ry1, num() + ox, num() + oy, num() + ox, num() + oy);
    } else if (C === "Q") quad(num() + ox, num() + oy, num() + ox, num() + oy);
    else if (C === "T") {
      const [qx, qy] = prev === "Q" || prev === "T" ? [2 * x - cx, 2 * y - cy] : [x, y];
      quad(qx, qy, num() + ox, num() + oy);
    } else if (C === "A") arc(num(), num(), num(), num(), num(), num() + ox, num() + oy);
    else { i++; continue; }
    prev = C;
  }
  close();
  return rings.map((r) => {
    const out = r.filter((p, k) => k === 0 || p[0] !== r[k - 1][0] || p[1] !== r[k - 1][1]);
    if (out.length && (out[0][0] !== out.at(-1)[0] || out[0][1] !== out.at(-1)[1])) out.push([...out[0]]);
    return out;
  });
}

const area = (ring) => {
  let a = 0;
  for (let k = 1; k < ring.length; k++) a += ring[k - 1][0] * ring[k][1] - ring[k][0] * ring[k - 1][1];
  return a / 2;
};
// Signed crossings of rings around a point (the winding number)
const winding = (rings, [px, py]) => {
  let w = 0;
  for (const r of rings) {
    for (let k = 1; k < r.length; k++) {
      const [x0, y0] = r[k - 1], [x1, y1] = r[k];
      if (y0 <= py) { if (y1 > py && (x1 - x0) * (py - y0) - (px - x0) * (y1 - y0) > 0) w++; }
      else if (y1 <= py && (x1 - x0) * (py - y0) - (px - x0) * (y1 - y0) < 0) w--;
    }
  }
  return w;
};

/**
 * Rings for a CIM geometry: y up, in the box, filled outlines clockwise and
 * holes anticlockwise (ArcGIS's rule), worked out from the SVG fill rule.
 */
export function ringsForCIM(d, box, rule = "nonzero") {
  const [, y0, , y1] = box;
  const rings = pathToRings(d).map((r) => r.map(([x, y]) => [x, y0 + y1 - y]));
  return rings.map((r) => {
    const a = area(r);
    if (!a) return r;
    // A point just inside this ring: off the middle of its longest edge, on the inside
    let best = 1, len = 0;
    for (let k = 1; k < r.length; k++) {
      const l = Math.hypot(r[k][0] - r[k - 1][0], r[k][1] - r[k - 1][1]);
      if (l > len) { len = l; best = k; }
    }
    const [ax, ay] = r[best - 1], [bx, by] = r[best];
    const s = (Math.sign(a) * 1e-3 * (Math.abs(box[2] - box[0]) || 1)) / (len || 1);
    const w = winding(rings, [(ax + bx) / 2 - (by - ay) * s, (ay + by) / 2 + (bx - ax) * s]);
    const filled = rule === "evenodd" ? w % 2 !== 0 : w !== 0;
    return filled === a < 0 ? r : [...r].reverse();
  });
}

// ---------------------------------------------------------------- symbols

const rgba = (hex, opacity = 1) => {
  const n = parseInt(String(hex ?? "#000000").replace("#", "").padEnd(6, "0").slice(0, 6), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255, Math.round(255 * Math.max(0, Math.min(1, opacity)))];
};
const on = (l) => l.enabled !== false;
const markers = (symbol) => (symbol?.layers ?? []).filter((l) => (l.type ?? "marker") === "marker");

/** The geometry a symbol is for: point (markers), line (strokes only) or polygon (has fills) */
export function symbolGeometry(symbol) {
  const layers = symbol?.layers ?? [];
  if (layers.some((l) => l.type === "fill")) return "polygon";
  if (layers.length && layers.every((l) => l.type === "stroke")) return "line";
  return "point";
}

/** A layer's colours once the class's are applied */
function paint(layer, opts) {
  const cc = layer.classColor, color = opts.color;
  const op = opts.opacity ?? 1;
  if ((layer.type ?? "marker") === "marker") {
    return {
      fill: (cc === "fill" || cc === "both") && color ? color : layer.fill,
      fillOpacity: (layer.fillOpacity ?? 1) * op,
      stroke: (cc === "stroke" || cc === "both") && color ? color : layer.stroke,
      strokeOpacity: (layer.strokeOpacity ?? 1) * op,
    };
  }
  return { color: cc && color ? color : layer.color, opacity: (layer.opacity ?? 1) * op };
}

/** How much a class's size scales the symbol: its largest marker becomes that size */
export function symbolScale(symbol, size) {
  const max = Math.max(0, ...markers(symbol).filter(on).map((l) => l.size ?? 0));
  return size && max ? size / max : 1;
}

const cimStroke = (color, width, { cap = "Round", dash } = {}) => ({
  type: "CIMSolidStroke", enable: true, color, width, capStyle: cap, joinStyle: "Round", miterLimit: 10,
  ...(dash?.length ? { effects: [{ type: "CIMGeometricEffectDashes", dashTemplate: dash, lineDashEnding: "NoConstraint" }] } : {}),
});
const CAP = { round: "Round", butt: "Butt", square: "Square" };

/** A layered symbol as an ArcGIS CIM symbol (the JSON a renderer or graphic takes) */
export function toCIM(symbol, opts = {}) {
  const icons = opts.icons ?? {};
  const geometry = opts.geometry ?? symbolGeometry(symbol);
  const layers = (symbol?.layers ?? []).filter(on);
  let cim;
  if (geometry === "point") {
    const scale = symbolScale(symbol, opts.size);
    cim = {
      type: "CIMPointSymbol",
      symbolLayers: layers.filter((l) => (l.type ?? "marker") === "marker").map((l) => {
        const ic = iconOf(l.icon, icons) ?? iconOf("shape/circle");
        const p = paint(l, opts);
        const [x0, y0, x1, y1] = ic.box;
        const fillLayers = [];
        if (p.stroke && (l.strokeWidth ?? 0) > 0) fillLayers.push(cimStroke(rgba(p.stroke, p.strokeOpacity), l.strokeWidth));
        if (p.fill) fillLayers.push({ type: "CIMSolidFill", enable: true, color: rgba(p.fill, p.fillOpacity) });
        return {
          type: "CIMVectorMarker", enable: true,
          size: (l.size ?? 12) * scale,
          offsetX: (l.offsetX ?? 0) * scale, offsetY: (l.offsetY ?? 0) * scale,
          rotation: l.rotation ?? 0,
          anchorPoint: { x: 0, y: 0 }, anchorPointUnits: "Relative",
          frame: { xmin: x0, ymin: y0, xmax: x1, ymax: y1 },
          scaleSymbolsProportionally: true, respectFrame: true,
          markerGraphics: [{
            type: "CIMMarkerGraphic",
            geometry: { rings: ringsForCIM(ic.d, ic.box, ic.rule) },
            symbol: { type: "CIMPolygonSymbol", symbolLayers: fillLayers },
          }],
        };
      }),
    };
  } else {
    cim = {
      type: geometry === "line" ? "CIMLineSymbol" : "CIMPolygonSymbol",
      symbolLayers: layers.map((l) => {
        const p = paint(l, opts);
        if (l.type === "fill") {
          if (l.hatch) {
            return {
              type: "CIMHatchFill", enable: true, rotation: l.hatch.angle ?? 45, separation: l.hatch.spacing ?? 6,
              lineSymbol: { type: "CIMLineSymbol", symbolLayers: [cimStroke(rgba(p.color, p.opacity), l.hatch.width ?? 1, { cap: "Butt" })] },
            };
          }
          return { type: "CIMSolidFill", enable: true, color: rgba(p.color, p.opacity) };
        }
        return cimStroke(rgba(p.color, p.opacity), l.width ?? 1, { cap: CAP[l.cap] ?? "Round", dash: l.dash });
      }),
    };
  }
  return { type: "cim", data: { type: "CIMSymbolReference", symbol: cim } };
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * The symbol as SVG markup, for legends and previews. box: the image's size
 * in px (the symbol is fitted into it, keeping its proportions).
 */
export function toSVG(symbol, opts = {}) {
  const icons = opts.icons ?? {};
  const box = opts.box ?? 24;
  const geometry = opts.geometry ?? symbolGeometry(symbol);
  const layers = (symbol?.layers ?? []).filter(on);
  const parts = [];
  if (geometry === "point") {
    const ms = layers.filter((l) => (l.type ?? "marker") === "marker");
    // Fit every marker (with its offset and stroke) into the box
    const ext = Math.max(1, ...ms.map((l) => ((l.size ?? 12) / 2) * (l.rotation % 90 ? Math.SQRT2 : 1)
      + Math.max(Math.abs(l.offsetX ?? 0), Math.abs(l.offsetY ?? 0)) + (l.strokeWidth ?? 0) / 2));
    const k = box / 2 / ext;
    for (const l of [...ms].reverse()) {
      const ic = iconOf(l.icon, icons) ?? iconOf("shape/circle");
      const p = paint(l, opts);
      const [x0, y0, x1, y1] = ic.box;
      const h = y1 - y0, s = ((l.size ?? 12) / h) * k;
      const tx = box / 2 + (l.offsetX ?? 0) * k, ty = box / 2 - (l.offsetY ?? 0) * k;
      const sw = (l.strokeWidth ?? 0) > 0 && p.stroke ? (l.strokeWidth * k) / s : 0;
      parts.push(`<path d="${esc(ic.d)}" transform="translate(${tx} ${ty}) rotate(${-(l.rotation ?? 0)}) scale(${s}) translate(${-(x0 + x1) / 2} ${-(y0 + y1) / 2})"`
        + ` fill="${p.fill ? esc(p.fill) : "none"}" fill-opacity="${p.fillOpacity}" fill-rule="${ic.rule ?? "nonzero"}"`
        + (sw ? ` stroke="${esc(p.stroke)}" stroke-opacity="${p.strokeOpacity}" stroke-width="${sw}" stroke-linejoin="round"` : "") + "/>");
    }
  } else {
    const shape = geometry === "line" ? `M${box * 0.1} ${box * 0.72} C${box * 0.4} ${box * 0.72} ${box * 0.6} ${box * 0.28} ${box * 0.9} ${box * 0.28}`
      : `M${box * 0.1} ${box * 0.1}H${box * 0.9}V${box * 0.9}H${box * 0.1}Z`;
    let defs = "";
    for (const [n, l] of [...layers].reverse().entries()) {
      const p = paint(l, opts);
      if (l.type === "fill") {
        if (l.hatch) {
          const id = `h${n}${Math.random().toString(36).slice(2, 7)}`;
          const sp = Math.max(2, l.hatch.spacing ?? 6) * 0.6;
          defs += `<pattern id="${id}" width="${sp}" height="${sp}" patternUnits="userSpaceOnUse" patternTransform="rotate(${-(l.hatch.angle ?? 45)})"><path d="M0 0H${sp}" stroke="${esc(p.color)}" stroke-opacity="${p.opacity}" stroke-width="${l.hatch.width ?? 1}"/></pattern>`;
          parts.push(`<path d="${shape}" fill="url(#${id})"/>`);
        } else parts.push(`<path d="${shape}" fill="${esc(p.color)}" fill-opacity="${p.opacity}"/>`);
      } else {
        parts.push(`<path d="${shape}" fill="none" stroke="${esc(p.color)}" stroke-opacity="${p.opacity}" stroke-width="${Math.min(l.width ?? 1, box / 3)}"`
          + ` stroke-linecap="${l.cap ?? "round"}" stroke-linejoin="round"${l.dash?.length ? ` stroke-dasharray="${l.dash.join(" ")}"` : ""}/>`);
      }
    }
    if (defs) parts.unshift(`<defs>${defs}</defs>`);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${box} ${box}" width="${box}" height="${box}">${parts.join("")}</svg>`;
}

// ---------------------------------------------------------------- canvas (WebGL apps)

/** Half the width a point symbol covers at a size, in px (offsets, rotation and strokes included) */
export function markerExtent(symbol, size) {
  const sc = symbolScale(symbol, size);
  return Math.max(0.5, ...markers(symbol).filter(on).map((l) => ((l.size ?? 12) * sc / 2) * (l.rotation % 90 ? Math.SQRT2 : 1)
    + Math.max(Math.abs(l.offsetX ?? 0), Math.abs(l.offsetY ?? 0)) * sc + (l.strokeWidth ?? 0) / 2));
}

/**
 * Paint a point symbol into a 2D canvas context, centred on its origin, in
 * px (y down). opts: { color, size, opacity, icons }. Needs Path2D (browsers).
 */
export function drawMarkers(ctx, symbol, opts = {}) {
  const sc = symbolScale(symbol, opts.size);
  for (const l of markers(symbol).filter(on).reverse()) {
    const ic = iconOf(l.icon, opts.icons ?? {}) ?? iconOf("shape/circle");
    const p = paint(l, opts);
    const [x0, y0, x1, y1] = ic.box;
    const s = ((l.size ?? 12) * sc) / (y1 - y0);
    const path = new Path2D(ic.d);
    ctx.save();
    ctx.translate((l.offsetX ?? 0) * sc, -(l.offsetY ?? 0) * sc);
    ctx.rotate((-(l.rotation ?? 0) * Math.PI) / 180);
    ctx.scale(s, s);
    ctx.translate(-(x0 + x1) / 2, -(y0 + y1) / 2);
    if (p.fill) {
      ctx.globalAlpha = p.fillOpacity;
      ctx.fillStyle = p.fill;
      ctx.fill(path, ic.rule ?? "nonzero");
    }
    if (p.stroke && (l.strokeWidth ?? 0) > 0) {
      ctx.globalAlpha = p.strokeOpacity;
      ctx.strokeStyle = p.stroke;
      ctx.lineWidth = l.strokeWidth / s;
      ctx.lineJoin = "round";
      ctx.stroke(path);
    }
    ctx.restore();
  }
  ctx.globalAlpha = 1;
}

/**
 * Paint a polygon symbol's fills and hatches into a 2D canvas context, inside
 * path (a Path2D). opts: { color, opacity, scale } (scale: canvas px per
 * symbol px, for hatch spacing and line widths). Strokes are left out: draw
 * them as lines (strokeLayers).
 */
export function fillPolygon(ctx, path, symbol, opts = {}) {
  const k = opts.scale ?? 1;
  for (const l of (symbol?.layers ?? []).filter((x) => on(x) && x.type === "fill").reverse()) {
    const p = paint(l, opts);
    ctx.save();
    ctx.globalAlpha = p.opacity;
    if (!l.hatch) {
      ctx.fillStyle = p.color;
      ctx.fill(path);
    } else {
      // Parallel lines across the canvas, clipped to the polygon
      ctx.clip(path);
      const { width: w, height: h } = ctx.canvas;
      const r = Math.hypot(w, h);
      const gap = Math.max(1, (l.hatch.spacing ?? 6) * k);
      ctx.translate(w / 2, h / 2);
      ctx.rotate((-(l.hatch.angle ?? 45) * Math.PI) / 180);
      ctx.strokeStyle = p.color;
      ctx.lineWidth = (l.hatch.width ?? 1) * k;
      ctx.beginPath();
      for (let y = -r; y <= r; y += gap) { ctx.moveTo(-r, y); ctx.lineTo(r, y); }
      ctx.stroke();
    }
    ctx.restore();
  }
  ctx.globalAlpha = 1;
}

/** A line or polygon symbol's strokes, bottom first, with the class colour applied: [{ color, opacity, width, dash, cap }] */
export function strokeLayers(symbol, opts = {}) {
  return (symbol?.layers ?? []).filter((l) => on(l) && l.type === "stroke").reverse().map((l) => {
    const p = paint(l, opts);
    return { color: p.color, opacity: p.opacity, width: l.width ?? 1, dash: l.dash ?? null, cap: l.cap ?? "round" };
  });
}
