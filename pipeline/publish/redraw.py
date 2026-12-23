"""選區重畫用的資料：apps/web/public/data/redraw/{縣市}.json（2024 年區域立委）。

最小單位是村里。兩種情況必須把幾個村里綁在一起指定：共用投票所（票拆不開），
以及界圖還沒把新設的里分開（無法判斷相鄰）。
"""

import csv
import gzip
import hashlib
import json
import math
from collections import Counter, defaultdict
from collections.abc import Iterable
from pathlib import Path

import polars as pl

from pipeline.publish.files import dump
from pipeline.publish.topo import decode_arcs, largest_part_centroid, polygons

YEAR = 2024
INTERIM = Path(f"data/interim/{YEAR}")
ATLAS = Path("data/raw/atlas")
STATUS = Path("data/raw/ris_status")
CROSSWALK = Path("data/published/crosswalk")
NO_PARTY = 999
# 沒有共用界線、但人工定義為相鄰的地方：（這一側, 另一側, 說明）。
# 8 碼是整個鄉鎮市區，11 碼是單一村里；兩側的村里兩兩相鄰。
LINKS = [
    (["10013220"], ["10013030"], "琉球鄉與東港鎮：東港與琉球之間的交通船"),
    (["64000100"], ["64000020"], "旗津區與鼓山區：渡輪"),
    (["64000100"], ["64000090"], "旗津區與前鎮區：過港隧道"),
    # 三重區被五股區的狹長土地隔成兩塊，公告的第 3 選舉區包含兩塊；取兩岸距離最近的里
    (
        ["65000020003"],
        ["65000020002"],
        "三重區兩側：中間隔著五股區的土地，公告的第 3 選舉區包含兩側",
    ),
    (
        ["65000020004"],
        ["65000020014", "65000020012"],
        "三重區兩側：中間隔著五股區的土地，公告的第 3 選舉區包含兩側",
    ),
]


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


def arcs_of(node: list | int) -> Iterable[int]:
    if isinstance(node, int):
        yield node if node >= 0 else ~node
    else:
        for n in node:
            yield from arcs_of(n)


def neighbours(topo: dict) -> dict[str, set[str]]:
    """共用界線才算相鄰；只有一個點相接不算。"""
    users: dict[int, set[str]] = defaultdict(set)
    out: dict[str, set[str]] = {}
    for g in topo["objects"]["villages"]["geometries"]:
        code = g["properties"]["VILLCODE"]
        out.setdefault(code, set())
        for a in arcs_of(g["arcs"]):
            users[a].add(code)
    for codes in users.values():
        for c in codes:
            out[c] |= codes - {c}
    return out


def merge_neighbours(
    main: dict[str, set[str]], fine: dict[str, set[str]], lost: set[str]
) -> dict[str, set[str]]:
    """把主界圖漏掉的小里補回來。

    小里消失後，它周圍的里會被畫成直接相接；這些里之間是否相鄰改以較細的界圖為準。
    """
    out = {c: set(n) for c, n in main.items()}
    for c in lost & set(fine):
        around = {n for n in fine[c] if n in main or n in lost}
        out.setdefault(c, set())
        for n in around:
            out[c].add(n)
            out.setdefault(n, set()).add(c)
        for a in around & set(main):
            for b in around & set(main):
                if b in out[a] and b not in fine[a]:
                    out[a].discard(b)
                    out[b].discard(a)
    return out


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


def population() -> dict[str, int]:
    """非原住民人口。同時檢查各身分合計等於總人口。"""
    out = {}
    for path in sorted(STATUS.glob("*.json.gz")):
        data = json.loads(gzip.decompress(path.read_bytes()).decode("utf-8-sig"))
        for r in data["responseData"]:
            n = {k: int(v) for k, v in r.items() if "total" in k}
            people = n["naborigine_total_m"] + n["naborigine_total_f"]
            indigenous = sum(v for k, v in n.items() if k.startswith("aborigine"))
            if people + indigenous != n["people_total"]:
                raise ValueError(f"{r['district_code']} 各身分人口合計不符")
            out[r["district_code"]] = people
        if int(data["totalDataSize"]) != 7748:
            raise ValueError("逐里人口筆數改變")
    return out


def origins(lost: set[str]) -> tuple[dict[str, str], list[set[str]]]:
    """（舊界圖代碼 → 現在的代碼, 界圖沒有分開的各組村里）。"""
    renamed: dict[str, str] = {}
    together: list[set[str]] = []
    whole = defaultdict(set)
    for r in csv.DictReader((CROSSWALK / "crosswalk_latest.csv").open(encoding="utf-8")):
        if r["from_year"] == "2020":
            whole[r["from_id"][:11]].add(r["to_id"][:11])
    for old, new in whole.items():
        if len(new) == 1:
            renamed[old] = next(iter(new))
        elif new & lost:
            together.append(new)
    names = pl.read_parquet(INTERIM / "villages.parquet").select("code", "name").rows()
    by_town = {(c[:8], n): c for c, n in names}
    for r in csv.DictReader((CROSSWALK / "review.csv").open(encoding="utf-8")):
        town = r["from_id"][:8]
        new = {by_town.get((town, n)) for n in r["candidates"].split("、")} - {None}
        if r["from_year"] in ("2020", "2018") and new & lost:
            together.append(new)
    return renamed, together


def votes_by_station(kind: str) -> tuple[pl.DataFrame, dict[str, list[str]], dict[str, str]]:
    """（投票所得票, 投票所 → 村里, 村里 → 選舉區）。"""
    here = pl.col("contest_id").str.starts_with(f"{YEAR}-{kind}")
    served = pl.read_parquet(INTERIM / "station_villages.parquet").filter(here)
    results = pl.read_parquet(INTERIM / "station_results.parquet").filter(here)
    cands = pl.read_parquet(INTERIM / "candidates.parquet").filter(here)
    villages: dict[str, list[str]] = defaultdict(list)
    district: dict[str, str] = {}
    for station, contest, v in served.select(
        "station_id", "contest_id", "village_version_id"
    ).iter_rows():
        villages[station].append(v[:11])
        if district.setdefault(v[:11], contest) != contest:
            raise ValueError(f"{v} 屬於兩個選舉區")
    rows = results.select("station_id", "candidate_id", "votes").join(
        cands.select("candidate_id", "party_id", "name"), on="candidate_id", validate="m:1"
    )
    if rows.height != results.height:
        raise ValueError(f"{kind} 有得票列找不到候選人")
    return rows, villages, district


def check_official(plan: dict, winners: dict[int, str]) -> list[str]:
    """現行選區圖必須連續，而且用原區域票算出的領先者就是當年的當選人。"""
    errors = []
    around = defaultdict(set)
    for i, j in plan["edges"] + plan["bridges"]:
        around[i].add(j)
        around[j].add(i)
    units = plan["units"]
    for d in range(1, plan["seats"] + 1):
        left = {i for i, u in enumerate(units) if u["d"] == d}
        votes: Counter = Counter()
        for i in left:
            votes.update(plan["votes"]["ly_district"][i])
        if plan["labels"][votes.most_common(1)[0][0]] != winners[d]:
            errors.append(f"{plan['name']}第 {d} 選舉區的領先者與當選人不符")
        queue = [left.pop()]
        while queue:
            found = around[queue.pop()] & left
            left -= found
            queue += found
        if left:
            errors.append(f"{plan['name']}第 {d} 選舉區在鄰接關係中不連續")
    return errors


def main(web: Path) -> list[str]:
    errors: list[str] = []
    names = dict(pl.read_parquet(INTERIM / "villages.parquet").select("code", "name").iter_rows())
    areas = dict(pl.read_parquet(INTERIM / "areas.parquet").select("code", "name").iter_rows())
    parties = dict(pl.read_parquet(INTERIM / "parties.parquet").iter_rows())
    main_topo = json.loads((ATLAS / "villages-10t.json").read_text("utf-8"))
    fine_topo = json.loads((ATLAS / "villages-fine.json").read_text("utf-8"))
    shapes = shapes_of(main_topo)
    lost = set(names) - set(shapes)
    touching = merge_neighbours(neighbours(main_topo), neighbours(fine_topo), lost)
    extra = restore(shapes_of(fine_topo), shapes, lost)
    shapes |= extra
    renamed, together = origins(lost - set(extra))
    people = population()
    if set(people) != set(names):
        raise ValueError("人口檔與選舉檔的村里不一致")

    elected = (
        pl.read_parquet(INTERIM / "candidates.parquet")
        .filter(pl.col("elected") & pl.col("contest_id").str.contains("ly_district"))
        .select("contest_id", "party_id", "name")
    )
    groups = Groups(names)
    ballots = {k: votes_by_station(k) for k in ("ly_party", "ly_district")}
    district = ballots["ly_district"][2]
    for _, served, _ in ballots.values():
        for villages in served.values():
            groups.join(villages)
    shared = {frozenset(v) for _, s, _ in ballots.values() for v in s.values() if len(v) > 1}
    for villages in together:
        groups.join(villages)

    seats = Counter(c.split("-")[2] for c in set(district.values()))
    for county in sorted(c for c, n in seats.items() if n > 1):
        members: dict[str, list[str]] = defaultdict(list)
        for c in sorted(names):
            if c.startswith(county):
                members[groups.find(c)].append(c)
        roots = sorted(members)
        index = {c: i for i, root in enumerate(roots) for c in members[root]}
        units = [
            {
                "v": members[root],
                "d": int(district[root][-2:]),
                "p": sum(people[c] for c in members[root]),
            }
            for root in roots
        ]
        for u in units:
            if len({district[c] for c in u["v"]}) > 1:
                errors.append(f"{county} 綁在一起的村里跨現行選舉區：{u['v']}")
            if len(u["v"]) > 1:
                station = any(set(s) <= set(u["v"]) for s in shared)
                u["why"] = "共用投票所" if station else "界圖尚未分開"

        # 界圖上的每塊圖形屬於哪個單位；舊代碼的圖形歸給改名或併入後的里
        areas_on_map = {}
        for code in shapes:
            now = code if code in index else renamed.get(code)
            if code.startswith(county) and now in index:
                areas_on_map[code] = index[now]
        if missing := set(range(len(units))) - set(areas_on_map.values()):
            errors.append(f"{county} 有單位沒有圖形：{[units[i]['v'] for i in missing]}")

        edges = set()
        for code, i in areas_on_map.items():
            for other in touching.get(code, ()):
                j = areas_on_map.get(other)
                if j is not None and i != j:
                    edges.add((min(i, j), max(i, j)))
        links = []
        bridges = set()
        for one, two, why in LINKS:
            if one[0].startswith(county):
                links.append(why)
                a, b = ({i for c, i in index.items() if c.startswith(tuple(s))} for s in (one, two))
                bridges |= {(min(i, j), max(i, j)) for i in a for j in b if i != j}

        # 兩種票源。無黨籍與未經推薦者逐人分開，不能合併成一個「政黨」
        votes = {}
        labels: dict[str, str] = {}
        for kind, (rows, served, _) in ballots.items():
            tally: list[Counter] = [Counter() for _ in units]
            independents: dict[str, str] = {}
            total = 0
            for station, cand, n, party, name in rows.iter_rows():
                if served[station][0][:5] != county:
                    continue
                key = str(party)
                if party == NO_PARTY and kind == "ly_district":
                    key = independents.setdefault(cand, f"i{len(independents) + 1}")
                    labels[key] = name
                else:
                    labels[key] = parties[party]
                total += n
                if n:
                    tally[index[served[station][0]]][key] += n
            if sum(sum(t.values()) for t in tally) != total:
                errors.append(f"{county} {kind} 票數不符")
            votes[kind] = tally
        towns = {c[:8]: areas[c[:8]] for c in index}
        stamp = hashlib.sha256(json.dumps([u["v"] for u in units]).encode()).hexdigest()[:8]
        plan = {
            "county": county,
            "name": areas[county],
            "year": YEAR,
            "seats": seats[county],
            "stamp": stamp,
            "towns": towns,
            "names": {c: names[c] for c in index},
            "units": units,
            "edges": sorted(edges),
            "bridges": sorted(bridges - edges),
            "links": sorted(set(links)),
            "map": areas_on_map,
            "extra": {
                c: {"c": largest_part_centroid(extra[c]), "p": extra[c]}
                for c in sorted(extra)
                if c.startswith(county)
            },
            "labels": labels,
            "votes": votes,
        }
        won = elected.filter(pl.col("contest_id").str.contains(f"-{county}-"))
        winners = {
            int(c[-2:]): name if p == NO_PARTY else parties[p] for c, p, name in won.iter_rows()
        }
        errors += check_official(plan, winners)
        dump(web / f"redraw/{county}.json", plan)
    return errors


if __name__ == "__main__":
    from pipeline.publish.web import WEB

    for problem in main(WEB):
        print(problem)
