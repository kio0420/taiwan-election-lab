"""把 TopoJSON 解成 GeoJSON 座標。只支援 Polygon 與 MultiPolygon。"""

import math
from collections import defaultdict


def decode_arcs(topology: dict) -> list[list[tuple[float, float]]]:
    sx, sy = topology["transform"]["scale"]
    tx, ty = topology["transform"]["translate"]
    out = []
    for arc in topology["arcs"]:
        x = y = 0
        line = []
        for dx, dy in arc:
            x, y = x + dx, y + dy
            line.append((round(x * sx + tx, 5), round(y * sy + ty, 5)))
        out.append(line)
    return out


def ring(arcs: list, indices: list[int]) -> list[tuple[float, float]]:
    points: list[tuple[float, float]] = []
    for i in indices:
        line = arcs[i] if i >= 0 else arcs[~i][::-1]
        points += line[1:] if points else line
    return points


def polygons(arcs: list, geometry: dict) -> list:
    """一律回傳 MultiPolygon 座標。沒有圖形時回傳空清單。"""
    if geometry["type"] == "Polygon":
        parts = [geometry["arcs"]]
    elif geometry["type"] == "MultiPolygon":
        parts = geometry["arcs"]
    else:
        return []
    return [[ring(arcs, r) for r in part] for part in parts]


def _area_centroid(points: list) -> tuple[float, float, float]:
    a = cx = cy = 0.0
    ox, oy = points[0]  # 移到原點附近，避免浮點誤差
    for (x0, y0), (x1, y1) in zip(points, points[1:], strict=False):
        x0, y0, x1, y1 = x0 - ox, y0 - oy, x1 - ox, y1 - oy
        cross = x0 * y1 - x1 * y0
        a += cross
        cx += (x0 + x1) * cross
        cy += (y0 + y1) * cross
    if a == 0:
        return 0.0, ox, oy
    return abs(a) / 2, ox + cx / (3 * a), oy + cy / (3 * a)


def largest_part_centroid(multipolygon: list) -> tuple[float, float]:
    """最大一塊的重心，供圓點與標籤定位；避免離島把點拉到海上。"""
    _, x, y = max(_area_centroid(part[0]) for part in multipolygon)
    return round(x, 5), round(y, 5)


# 較細界圖的投影：麥卡托，投影中心在這個經緯度（見該套件 mercatorTw 的 rotate 參數）
CENTRE = (120.97, 23.60)
TILT = math.radians(-CENTRE[1])


def project(lon: float, lat: float) -> tuple[float, float]:
    a, b = math.radians(lon - CENTRE[0]), math.radians(lat)
    x, y, z = math.cos(b) * math.cos(a), math.cos(b) * math.sin(a), math.sin(b)
    x, z = x * math.cos(TILT) - z * math.sin(TILT), z * math.cos(TILT) + x * math.sin(TILT)
    return math.atan2(y, x), math.atanh(z)


def unproject(u: float, v: float) -> tuple[float, float]:
    z = math.tanh(v)
    x, y = math.cos(u) / math.cosh(v), math.sin(u) / math.cosh(v)
    x, z = x * math.cos(TILT) + z * math.sin(TILT), z * math.cos(TILT) - x * math.sin(TILT)
    return math.degrees(math.atan2(y, x)) + CENTRE[0], math.degrees(math.asin(z))


def fit(pairs: list[tuple[float, float]]) -> tuple[float, float]:
    """最小平方直線 y = a x + b。"""
    n = len(pairs)
    mx, my = sum(x for x, _ in pairs) / n, sum(y for _, y in pairs) / n
    a = sum((x - mx) * (y - my) for x, y in pairs) / sum((x - mx) ** 2 for x, _ in pairs)
    return a, my - a * mx


def middle(shape: list) -> tuple[float, float]:
    xs = [p[0] for part in shape for p in part[0]]
    ys = [p[1] for part in shape for p in part[0]]
    return (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2


def shapes_of(topo: dict) -> dict[str, list]:
    arcs = decode_arcs(topo)
    out: dict[str, list] = defaultdict(list)
    for g in topo["objects"]["villages"]["geometries"]:
        out[g["properties"]["VILLCODE"]] += polygons(arcs, g)
    return out


def restore(fine: dict[str, list], main: dict[str, list], lost: set[str]) -> dict[str, list]:
    """較細的界圖是平面座標；用兩份都有的村里求出縮放與平移，轉回經緯度。"""
    known = [c for c in fine if c in main and c[0] in "16" and c[:5] != "10016"]
    centres = [(middle(fine[c]), middle(main[c])) for c in known]
    flat = [project(*m) for _, m in centres]
    ax, bx = fit([(f[0], p[0]) for (f, _), p in zip(centres, flat, strict=True)])
    ay, by = fit([(f[1], p[1]) for (f, _), p in zip(centres, flat, strict=True)])

    def lonlat(x: float, y: float) -> tuple[float, float]:
        lon, lat = unproject(ax * x + bx, ay * y + by)
        return round(lon, 5), round(lat, 5)

    off = [math.dist(lonlat(*f), m) for f, m in centres]
    if sorted(off)[len(off) // 2] > 0.0003:  # 中位誤差約 30 公尺
        raise ValueError("較細的界圖無法換算成經緯度")
    return {
        c: [[[lonlat(*p) for p in ring] for ring in part] for part in fine[c]]
        for c in lost & set(fine)
    }
