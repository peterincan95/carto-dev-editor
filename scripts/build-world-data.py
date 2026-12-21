"""Build the world sample's data (samples/world) from Natural Earth.

Reads sample-data/ (Natural Earth 10m cultural and physical vectors, and the
SR_HR_UD shaded relief), projects everything to Equal Earth, and writes
samples/world/public/data/. Neither folder is in git: run this after a clone.

    python -u scripts/build-world-data.py            # everything
    python -u scripts/build-world-data.py vectors    # only the vector layers
    python -u scripts/build-world-data.py relief     # only the relief tiles
    python -u scripts/build-world-data.py land       # only the land polygons

Output (coordinates are Equal Earth on a unit sphere, x -XMAX..XMAX, y -YMAX..YMAX, y up):

    world.json                 extent, and each layer's counts
    <layer>.pos.bin            float32 x, y per vertex. Lines: a NaN vertex ends each line
    <layer>.fid.bin            uint16 feature index per vertex
    <layer>.idx.bin            uint32 triangle indices (polygons only)
    land                       Natural Earth's land polygons, one class ("land"), under everything else
    countryedges               each country's rings as lines (its symbol's strokes), feature = country
    <layer>.json               per feature: c class id, r rank (when the source has one), n name, p population
    relief.json                the tile pyramid: tile size, zoom levels, which tiles exist
    relief/<z>/<x>/<y>.webp    grey shaded relief tiles; x from the left, y from the top

Needs numpy, pillow, pyshp and shapely.
"""
import json
import math
import sys
import time
from pathlib import Path

import numpy as np
import shapefile
import shapely
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "sample-data"
CULTURAL = SRC / "10m_cultural" / "10m_cultural"
PHYSICAL = SRC / "10m_physical"
RELIEF = SRC / "SR_HR_UD" / "SR_HR_UD.tif"
OUT = ROOT / "samples" / "world" / "public" / "data"

# Equal Earth (Šavrič, Patterson & Jenny, 2018), as in ucdp-explorer
A1, A2, A3, A4 = 1.340264, -0.081106, 0.000893, 0.003796
M = math.sqrt(3) / 2
THETA_MAX = math.asin(M)


def forward(lon, lat):
    lam = np.radians(lon)
    theta = np.arcsin(M * np.sin(np.radians(lat)))
    t2 = theta * theta
    t6 = t2 ** 3
    x = lam * np.cos(theta) / (M * (A1 + 3 * A2 * t2 + t6 * (7 * A3 + 9 * A4 * t2)))
    y = theta * (A1 + A2 * t2 + t6 * (A3 + A4 * t2))
    return x, y


def inverse(x, y):
    """lon, lat in degrees, and whether each point is on the globe"""
    th = np.clip(y / A1, -THETA_MAX, THETA_MAX)
    for _ in range(8):
        t2 = th * th
        t6 = t2 ** 3
        f = th * (A1 + A2 * t2 + t6 * (A3 + A4 * t2)) - y
        df = A1 + 3 * A2 * t2 + t6 * (7 * A3 + 9 * A4 * t2)
        th = np.clip(th - f / df, -THETA_MAX, THETA_MAX)
    t2 = th * th
    t6 = t2 ** 3
    lam = M * x * (A1 + 3 * A2 * t2 + t6 * (7 * A3 + 9 * A4 * t2)) / np.cos(th)
    phi = np.arcsin(np.clip(np.sin(th) / M, -1, 1))
    inside = (np.abs(lam) <= math.pi) & (np.abs(y) <= YMAX)
    return np.degrees(lam), np.degrees(phi), inside


XMAX = float(forward(np.array(180.0), np.array(0.0))[0])
YMAX = float(forward(np.array(0.0), np.array(90.0))[1])

# Simplification, in Equal Earth units: at the deepest relief zoom a screen pixel is about 1.6e-4
TOLERANCE = 6e-5


class Progress:
    def __init__(self, stage, total):
        self.stage, self.total, self.start, self.last = stage, total, time.time(), 0

    def step(self, done, force=False):
        now = time.time()
        if not force and now - self.last < 2 and done < self.total:
            return
        self.last = now
        took = now - self.start
        eta = took / done * (self.total - done) if done else 0
        print(f"  {self.stage}: {done}/{self.total} ({done / self.total:.0%}), {took:.0f} s, ETA {eta:.0f} s", flush=True)


def project(geom):
    return shapely.transform(geom, lambda c: np.column_stack(forward(c[:, 0], c[:, 1])))


def reader(path):
    return shapefile.Reader(str(path), encoding="utf-8", encodingErrors="replace")


def field(rec, *names, default=None):
    for n in names:
        if n in rec:
            return rec[n]
    return default


def write_layer(name, kind, pos, fid, feats, idx=None):
    np.asarray(pos, dtype="<f4").tofile(OUT / f"{name}.pos.bin")
    np.asarray(fid, dtype="<u2").tofile(OUT / f"{name}.fid.bin")
    if idx is not None:
        np.asarray(idx, dtype="<u4").tofile(OUT / f"{name}.idx.bin")
    (OUT / f"{name}.json").write_text(json.dumps(feats, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    out = {"kind": kind, "vertices": len(pos) // 2, "features": len(feats["c"])}
    if idx is not None:
        out["indices"] = len(idx)
    print(f"  {name}: {out['features']} features, {out['vertices']} vertices" + (f", {len(idx) // 3} triangles" if idx is not None else ""), flush=True)
    return out


def feats_of(records, classify, rank=True, names=False, pop=False):
    f = {"c": [classify(r) for r in records]}
    if rank:
        f["r"] = [int(field(r, "SCALERANK", "scalerank", default=0) or 0) for r in records]
    if names:
        f["n"] = [field(r, "NAME", "name", default="") for r in records]
    if pop:
        f["p"] = [int(field(r, "POP_MAX", default=0) or 0) for r in records]
    return f


def lines(name, path, classify, rank=True):
    r = reader(path)
    records = [rec.as_dict() for rec in r.records()]
    keep = [i for i, rec in enumerate(records) if classify(rec) is not None and r.shape(i).shapeType != shapefile.NULL]
    pos, fid = [], []
    prog = Progress(name, len(keep))
    for n, i in enumerate(keep):
        geom = project(shapely.geometry.shape(r.shape(i).__geo_interface__)).simplify(TOLERANCE)
        parts = geom.geoms if hasattr(geom, "geoms") else [geom]
        for part in parts:
            c = np.asarray(part.coords)[:, :2]
            if len(c) < 2:
                continue
            pos.append(c.ravel())
            pos.append(np.array([np.nan, np.nan]))
            fid.append(np.full(len(c) + 1, n))
        prog.step(n + 1)
    feats = feats_of([records[i] for i in keep], classify, rank)
    return write_layer(name, "line", np.concatenate(pos), np.concatenate(fid), feats)


def triangulate(poly, n, verts, index, fid, idx):
    """Add a polygon's triangles for feature n, sharing its vertices"""
    for tri in shapely.get_parts(shapely.constrained_delaunay_triangles(poly)):
        for x, y in list(tri.exterior.coords)[:3]:
            key = (x, y, n)
            if key not in index:
                index[key] = len(verts)
                verts.append((x, y))
                fid.append(n)
            idx.append(index[key])


def land():
    r = reader(PHYSICAL / "ne_10m_land.shp")
    records = [rec.as_dict() for rec in r.records()]
    verts, index, fid, idx = [], {}, [], []
    prog = Progress("land", len(records))
    for n, rec in enumerate(records):
        geom = shapely.make_valid(project(shapely.geometry.shape(r.shape(n).__geo_interface__)).simplify(TOLERANCE))
        for poly in shapely.get_parts(geom):
            if poly.geom_type == "Polygon":
                triangulate(poly, n, verts, index, fid, idx)
        prog.step(n + 1)
    return write_layer("land", "polygon", np.asarray(verts).ravel(), fid, {"c": ["land"] * len(records)}, idx)


def countries():
    r = reader(CULTURAL / "ne_10m_admin_0_countries.shp")
    records = [rec.as_dict() for rec in r.records()]
    verts, index, fid, idx = [], {}, [], []
    edges, edge_fid = [], []   # each country's rings as lines, for its symbol's strokes
    prog = Progress("countries", len(records))
    for n, rec in enumerate(records):
        geom = project(shapely.geometry.shape(r.shape(n).__geo_interface__)).simplify(TOLERANCE)
        geom = shapely.make_valid(geom)
        polys = [g for g in shapely.get_parts(geom) if g.geom_type == "Polygon"]
        for poly in polys:
            for ring in [poly.exterior, *poly.interiors]:
                c = np.asarray(ring.coords)[:, :2]
                edges += [c.ravel(), np.array([np.nan, np.nan])]
                edge_fid.append(np.full(len(c) + 1, n))
            triangulate(poly, n, verts, index, fid, idx)
        prog.step(n + 1)
    feats = feats_of(records, lambda rec: f"c{rec['MAPCOLOR7']}", rank=False, names=True)
    write_layer("countryedges", "line", np.concatenate(edges), np.concatenate(edge_fid), {"c": feats["c"]})
    return write_layer("countries", "polygon", np.asarray(verts).ravel(), fid, feats, idx)


def cities():
    r = reader(CULTURAL / "ne_10m_populated_places.shp")
    records = [rec.as_dict() for rec in r.records()]
    pts = np.array([s.points[0] for s in r.iterShapes()])
    x, y = forward(pts[:, 0], pts[:, 1])

    def classify(rec):
        k = rec["FEATURECLA"].lower()
        if k.startswith("admin-0"):
            return "capital"
        if k.startswith("admin-1"):
            return "admin1"
        return "place"

    feats = feats_of(records, classify, names=True, pop=True)
    return write_layer("cities", "point", np.column_stack([x, y]).ravel(), np.arange(len(records)), feats)


ROAD_CLASSES = {
    "Major Highway": "major", "Beltway": "major", "Bypass": "major",
    "Secondary Highway": "secondary",
    "Road": "road", "Track": "road", "Unknown": "road",
    "Ferry Route": "ferry", "Ferry, seasonal": "ferry",
}


def border_class(rec):
    k = rec["FEATURECLA"].lower()
    if k.startswith("international"):
        return "international"
    if k.startswith(("overlay", "lease")):
        return "limit"
    return "disputed"


def state_class(rec):
    return "statistical" if "statistical" in rec["FEATURECLA"].lower() else "boundary"


def vectors():
    print("Vectors", flush=True)
    layers = {
        "land": land(),
        "countries": countries(),
        "countryedges": None,   # written with the countries
        "coastline": lines("coastline", PHYSICAL / "ne_10m_coastline.shp", lambda rec: "coast"),
        "states": lines("states", CULTURAL / "ne_10m_admin_1_states_provinces_lines.shp", state_class),
        "borders": lines("borders", CULTURAL / "ne_10m_admin_0_boundary_lines_land.shp", border_class),
        "roads": lines("roads", CULTURAL / "ne_10m_roads.shp", lambda rec: ROAD_CLASSES.get(rec["type"])),
        "cities": cities(),
    }
    layers["countryedges"] = {"kind": "line", "features": layers["countries"]["features"],
                              "vertices": int((OUT / "countryedges.pos.bin").stat().st_size // 8)}
    return layers


# ---------------------------------------------------------------- relief

TILE = 256
MAX_ZOOM = 7       # 128 tiles across: about the source's 32400 pixels
QUALITY = 82


def relief():
    print("Relief", flush=True)
    Image.MAX_IMAGE_PIXELS = None
    im = Image.open(RELIEF)
    im.load()
    # The source's georeferencing (its .tfw): pixel centres from -179.998, 89.991, 1/90 degree apart
    tfw = [float(v) for v in RELIEF.with_suffix(".tfw").read_text().split()]
    step, lon0, lat0 = tfw[0], tfw[4], tfw[5]
    # Halved copies, for zooms where a tile pixel covers several source pixels
    levels = [np.asarray(im)]
    while levels[-1].shape[1] > 2048:
        im = im.reduce(2)
        levels.append(np.asarray(im))
    print(f"  source {levels[0].shape[1]}x{levels[0].shape[0]}, {len(levels)} levels", flush=True)

    px0 = math.radians(step) / (M * A1)   # a source pixel's width at the equator, in Equal Earth units
    plan = []
    for z in range(MAX_ZOOM + 1):
        size = 2 * XMAX / 2 ** z
        rows = math.ceil(2 * YMAX / size)
        level = max(0, min(len(levels) - 1, int(math.floor(math.log2(size / TILE / px0)))))
        plan.append((z, size, rows, level))
    total = sum(2 ** z * rows for z, _, rows, _ in plan)
    prog = Progress("relief tiles", total)
    done, exists = 0, {}
    offs = (np.arange(TILE) + 0.5) / TILE
    for z, size, rows, level in plan:
        src = levels[level]
        f = 2 ** level
        lstep = step * f
        llon0 = lon0 - step / 2 + lstep / 2
        llat0 = lat0 + step / 2 - lstep / 2
        h, w = src.shape
        flags = []
        for ty in range(rows):
            row = []
            for tx in range(2 ** z):
                done += 1
                xs = -XMAX + (tx + offs) * size
                ys = YMAX - (ty + offs) * size
                gx, gy = np.meshgrid(xs, ys)
                lon, lat, inside = inverse(gx, gy)
                if not inside.any():
                    row.append("0")
                    prog.step(done)
                    continue
                # Bilinear, from pixel centres; longitude wraps
                cx = (lon - llon0) / lstep
                cy = np.clip((llat0 - lat) / lstep, 0, h - 1)
                x0 = np.floor(cx).astype(int)
                y0 = np.minimum(np.floor(cy).astype(int), h - 2)
                fx, fy = cx - x0, cy - y0
                x0m, x1m = x0 % w, (x0 + 1) % w
                v = (src[y0, x0m] * (1 - fx) * (1 - fy) + src[y0, x1m] * fx * (1 - fy)
                     + src[y0 + 1, x0m] * (1 - fx) * fy + src[y0 + 1, x1m] * fx * fy)
                v = np.where(inside, v, 0)
                d = OUT / "relief" / str(z) / str(tx)
                d.mkdir(parents=True, exist_ok=True)
                Image.fromarray(np.clip(v + 0.5, 0, 255).astype(np.uint8), "L").save(d / f"{ty}.webp", "WEBP", quality=QUALITY, method=4)
                row.append("1")
                prog.step(done)
            flags.append("".join(row))
        exists[z] = flags
    prog.step(done, force=True)
    size_mb = sum(p.stat().st_size for p in (OUT / "relief").rglob("*.webp")) / 1e6
    print(f"  {sum(r.count('1') for f in exists.values() for r in f)} tiles, {size_mb:.0f} MB", flush=True)
    return {"tileSize": TILE, "maxZoom": MAX_ZOOM, "tiles": exists}


def main():
    what = sys.argv[1] if len(sys.argv) > 1 else "all"
    if not SRC.exists():
        sys.exit(f"{SRC} is missing: put Natural Earth's 10m_cultural, 10m_physical and SR_HR_UD folders there (see the README)")
    OUT.mkdir(parents=True, exist_ok=True)
    meta_path = OUT / "world.json"
    meta = json.loads(meta_path.read_text()) if meta_path.exists() else {}
    meta.update({"projection": "equal-earth", "xMax": XMAX, "yMax": YMAX})
    if what in ("all", "vectors"):
        meta["layers"] = vectors()
    if what == "land":
        meta["layers"] = {"land": land(), **{k: v for k, v in meta.get("layers", {}).items() if k != "land"}}
    if what in ("all", "relief"):
        (OUT / "relief.json").write_text(json.dumps(relief(), separators=(",", ":")))
    meta_path.write_text(json.dumps(meta, indent=1))
    print("Done", flush=True)


if __name__ == "__main__":
    main()
