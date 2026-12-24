"""把官方村里界圖整理成 2024 年選舉的界線：data/published/boundary/。

官方檔是 2026-11-26 版。2024 年之後才分出來的里併回原來的里；互相重組、無法還原的里合成一塊，
不單獨顯示。合併關係以舊界圖（2021 年版）與官方檔的重疊面積判斷，逐筆寫入 merges.csv。
2026 年的選舉直接用官方檔的里，和 2024 年不同的另存在 now。

只有更換官方檔時才需要重跑：uv run --group boundary python -m pipeline.boundary
"""

import csv
import gzip
import io
import json
import math
import sys
import zipfile
from collections import defaultdict
from collections.abc import Iterable
from pathlib import Path

RAW = Path("data/raw/boundary/villages-20261126.zip")
SHA256 = "7bc55401f57c4e942639b97bfcae4dbfa356de43437c71b30454f773d4ae98cb"
MAIN, SANHE = "VILLAGE_NLSC_1151126", "Village_Sanhe"
ATLAS = Path("data/raw/atlas")
OUT = Path("data/published/boundary")
SHAPES = OUT / "boundary.json.gz"
YEAR = 2024

SHARE = 0.05  # 重疊低於 5% 視為兩份界圖的誤差
SHIFT = 25  # 邊界平均相差幾公尺以上算明顯不同
TOUCH = 1  # 共用界線至少 1 公尺才算相鄰
SPECK = 500  # 平方公尺；最大一塊以外，比這小的碎塊不畫
SIMPLIFY = {"villages": 20, "towns": 90, "counties": 300}  # 公尺
# 地圖範圍。東沙、太平島、釣魚臺列嶼在範圍外，畫進去會讓本島縮得看不清楚
FRAME = (118.1, 21.85, 122.1, 26.4)

# 平面化：中央緯度的等距近似，只用來比較面積與長度
KX, KY = math.cos(math.radians(23.8)) * 111320, 110770


class Groups:
    """併查集。"""

    def __init__(self, items: Iterable[str]):
        self.parent = {i: i for i in items}

    def find(self, x: str) -> str:
        while self.parent[x] != x:
            x = self.parent[x]
        return x

    def join(self, items: Iterable[str]) -> None:
        first, *rest = sorted({self.find(i) for i in items})
        for r in rest:
            self.parent[r] = first


def combine(
    now: Iterable[str], then: Iterable[str], shares: dict[str, dict[str, float]]
) -> dict[tuple[str, ...], list[str]]:
    """回傳 {2024 年的里: 組成它的官方圖形}。鍵有兩個以上的里時，表示無法分開。

    shares[現在的里][當時的里]：重疊面積占「現在的里」與「當時的里」兩者比例的較大值。
    只看有增減的里；代碼沒變的里，除非收下了撤除的里，否則各自獨立。
    """
    now, then = set(now), set(then)
    groups = Groups(then)
    owner = {c: c for c in now & then}
    for c in sorted(now - then):
        old = [o for o, s in shares.get(c, {}).items() if s >= SHARE]
        if not old:
            raise ValueError(f"新設的 {c} 找不到原來的里")
        groups.join(old)
        owner[c] = old[0]
    for o in sorted(then - now):
        for c in now & then:
            if shares.get(c, {}).get(o, 0) >= SHARE:
                groups.join([o, c])
    members, pieces = defaultdict(list), defaultdict(list)
    for o in sorted(then):
        members[groups.find(o)].append(o)
    for c in sorted(now):
        pieces[groups.find(owner[c])].append(c)
    return {tuple(m): pieces[root] for root, m in members.items() if pieces[root]}


def segments(geometry) -> Iterable[tuple[tuple, tuple]]:
    for part in getattr(geometry, "geoms", [geometry]):
        for ring in (part.exterior, *part.interiors):
            points = list(ring.coords)
            yield from zip(points, points[1:], strict=False)


def neighbours(shapes: dict[str, object], least: float = TOUCH) -> list[tuple[str, str]]:
    """共用一段界線才算相鄰；只有一個點相接不算。座標單位是公尺。"""
    owner: dict[tuple, str] = {}
    shared: dict[tuple[str, str], float] = defaultdict(float)
    for code, geometry in shapes.items():
        for p, q in segments(geometry):
            key = (p, q) if p < q else (q, p)
            other = owner.setdefault(key, code)
            if other != code:
                shared[min(code, other), max(code, other)] += math.dist(p, q)
    return sorted(k for k, length in shared.items() if length >= least)


def known_changes() -> set[tuple[str, str]]:
    """2021 年 9 月以後有紀錄的調整：（鄉鎮, 村里）。"""
    out = set()
    with Path("data/village_changes.csv").open(encoding="utf-8") as f:
        for r in csv.DictReader(f):
            if r["date"] >= "2021-09":
                out |= {(r["town"], r["from"]), (r["town"], r["to"])}
    return out


def main() -> int:
    import hashlib

    import polars as pl
    import shapefile
    import shapely
    from shapely import STRtree, affinity
    from shapely.geometry import MultiPolygon, Polygon, shape

    from pipeline.names import same_village
    from pipeline.publish.topo import restore, shapes_of

    if hashlib.sha256(RAW.read_bytes()).hexdigest() != SHA256:
        raise ValueError(f"{RAW} 不是預期的版本")

    def plane(g):
        return affinity.scale(g, KX, KY, origin=(120, 23))

    def read(name: str) -> list[tuple[dict, object]]:
        with zipfile.ZipFile(RAW) as z:
            parts = {e: io.BytesIO(z.read(f"{name}.{e}")) for e in ("shp", "dbf", "shx")}
        reader = shapefile.Reader(**parts, encoding="utf-8")
        return [
            (r.record.as_dict(), plane(shape(r.shape.__geo_interface__)))
            for r in reader.iterShapeRecords()
        ]

    rows = read(MAIN)
    if not shapely.coverage_is_valid([g for _, g in rows]):
        raise ValueError("官方檔的圖形有重疊或縫隙")
    now = {r["VILLCODE"]: g for r, g in rows}
    label = {r["VILLCODE"]: r["VILLNAME"] for r, _ in rows}
    numbered = {c for c in now if c.isdigit()}  # 其餘是河面、港區等未編定村里的地方
    (sanhe, overlay) = read(SANHE)[0]
    island = sanhe["VILLCODE"]  # 與鄰近鄉鎮的村重疊，官方另存一檔

    interim = Path(f"data/interim/{YEAR}")
    names = dict(pl.read_parquet(interim / "villages.parquet").select("code", "name").iter_rows())
    towns = dict(pl.read_parquet(interim / "areas.parquet").select("code", "name").iter_rows())
    for c in numbered & set(names):
        if not same_village(names[c], label[c]):
            raise ValueError(f"{c} 名稱不同：{names[c]}、{label[c]}")

    # 舊界圖有兩版，較新的漏掉一些小里，由較細的補上
    drawn, fine = (
        shapes_of(json.loads((ATLAS / f"villages-{v}.json").read_text("utf-8")))
        for v in ("10t", "fine")
    )
    drawn = {c: g for c, g in drawn.items() if c and g}
    drawn |= restore(fine, drawn, set(fine) - set(drawn))
    old = {
        c: plane(shapely.union_all([shapely.make_valid(Polygon(p[0], p[1:])) for p in g]))
        for c, g in drawn.items()
    }

    then = set(names) - {island}
    codes = [c for c in old if c in then]
    tree = STRtree([old[c] for c in codes])
    shares: dict[str, dict[str, float]] = {}
    changed = then - numbered
    for c in numbered:
        found = {}
        for i in tree.query(now[c]):
            o = codes[i]
            if c in then and o not in changed:
                continue
            both = now[c].intersection(old[o]).area
            found[o] = max(both / now[c].area, both / old[o].area if o in changed else 0)
        shares[c] = dict(sorted(found.items(), key=lambda x: -x[1]))
    merged = combine(numbered, then, shares)
    if lost := then - {o for m in merged for o in m}:
        raise ValueError(f"沒有圖形：{sorted(lost)}")

    layer = {m[0]: shapely.coverage_union_all([now[c] for c in p]) for m, p in merged.items()}
    members = {m[0]: list(m) for m in merged}
    touch = neighbours(layer)
    touch += [(island, c) for c, g in layer.items() if g.intersection(overlay).area > SPECK]

    explained = known_changes()
    unsure = []
    for code, group in members.items():
        if len(group) > 1 or code not in old:
            continue
        shift = layer[code].symmetric_difference(old[code]).area / layer[code].length
        if shift > SHIFT and (towns[code[:8]], names[code]) not in explained:
            unsure.append((code, round(shift)))

    frame = plane(shapely.box(*FRAME))

    def coordinates(g) -> list:
        parts = sorted(getattr(g, "geoms", [g]), key=lambda p: -p.area)
        parts = [p for i, p in enumerate(parts) if i == 0 or p.area >= SPECK]
        out = []
        for p in parts:
            rings = []
            for ring in (p.exterior, *p.interiors):
                line: list[tuple[float, float]] = []
                for x, y in ring.coords:
                    q = (round(120 + (x - 120) / KX, 5), round(23 + (y - 23) / KY, 5))
                    if not line or q != line[-1]:
                        line.append(q)
                if len(line) >= 4:
                    rings.append(line)
                elif ring is p.exterior:
                    break
            if rings:
                out.append(rings)
        return out

    def visible(g):
        return MultiPolygon([p for p in getattr(g, "geoms", [g]) if p.intersects(frame)])

    def simplified(items: dict[str, object], level: str) -> dict[str, list]:
        keys = [k for k, g in items.items() if not visible(g).is_empty]
        lines = shapely.coverage_simplify([visible(items[k]) for k in keys], SIMPLIFY[level])
        return {k: coordinates(g) for k, g in sorted(zip(keys, lines, strict=True))}

    def dissolve(length: int) -> dict[str, object]:
        by = defaultdict(list)
        for c, g in now.items():
            by[c[:length]].append(g)
        return {c: shapely.coverage_union_all(g) for c, g in by.items()}

    # 未編定的地方也參與簡化，界線才會一致，最後再拿掉
    rest = {c: g for c, g in now.items() if c not in numbered}
    villages = simplified(layer | rest, "villages")
    villages = {c: g for c, g in villages.items() if c not in rest}
    if short := set(layer) - {c for c, g in villages.items() if g}:
        raise ValueError(f"簡化後消失：{sorted(short)}")
    villages[island] = coordinates(shapely.simplify(overlay, SIMPLIFY["villages"]))

    OUT.mkdir(parents=True, exist_ok=True)
    # 2024 年之後調整過的里，現在的圖形
    later = {c: now[c] for m, p in merged.items() if len(m) > 1 or p != list(m) for c in p}
    data = {
        "source": {"file": RAW.name, "sha256": SHA256, "date": "2026-11-26"},
        "groups": {c: m for c, m in sorted(members.items()) if len(m) > 1},
        "overlay": [island],
        "unsure": sorted(c for c, _ in unsure),
        "touch": sorted(touch),
        "villages": villages,
        "now": simplified(later, "villages"),
        "towns": simplified(dissolve(8), "towns"),
        "counties": simplified(dissolve(5), "counties"),
    }
    text = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    SHAPES.write_bytes(gzip.compress(text.encode(), mtime=0))

    def write(name: str, header: list[str], rows: list) -> None:
        with (OUT / name).open("w", encoding="utf-8", newline="") as f:
            writer = csv.writer(f, lineterminator="\n")
            writer.writerows([header, *rows])

    rows = []
    for m, pieces in sorted(merged.items()):
        if len(m) == 1 and pieces == list(m):
            continue
        rows.append(
            [
                "、".join(m),
                towns[m[0][:5]] + towns[m[0][:8]],
                "、".join(names[o] for o in m),
                "、".join(pieces),
                "、".join(label[c] for c in pieces),
                "合併還原" if len(m) == 1 else "無法分開",
                "；".join(
                    f"{label[c]}←"
                    + "、".join(f"{names[o]}{s:.0%}" for o, s in shares[c].items() if s >= SHARE)
                    for c in pieces
                    if any(s >= SHARE for s in shares[c].values())
                ),
            ]
        )
    write(
        "merges.csv",
        ["codes_2024", "town", "names_2024", "codes_2026", "names_2026", "result", "overlap"],
        rows,
    )
    write(
        "unsure.csv",
        ["village_code", "town", "village", "mean_shift_m"],
        [[c, towns[c[:5]] + towns[c[:8]], names[c], s] for c, s in sorted(unsure)],
    )
    points = {k: sum(len(r) for g in data[k].values() for p in g for r in p) for k in SIMPLIFY}
    alone = sum(len(m) for m in data["groups"].values())
    print(f"{len(names)} 個村里，{alone} 個無法分開（{len(data['groups'])} 組），點數 {points}")
    print(f"邊界與 2021 年版明顯不同且沒有紀錄：{len(unsure)} 個")
    print(f"{SHAPES}：{SHAPES.stat().st_size / 1e6:.1f} MB")
    return 0


if __name__ == "__main__":
    sys.exit(main())
