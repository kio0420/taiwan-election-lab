"""把 TopoJSON 解成 GeoJSON 座標。只支援 Polygon 與 MultiPolygon。"""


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
