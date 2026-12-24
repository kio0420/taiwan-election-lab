"""選區重畫用的資料：apps/web/public/data/redraw/{縣市}.json（2024 年區域立委）。

最小單位是村里。兩種情況必須把幾個村里綁在一起指定：共用投票所（票拆不開），
以及 2024 年之後重組、界圖無法還原的里（無法判斷相鄰）。
"""

import gzip
import hashlib
import json
from collections import Counter, defaultdict
from pathlib import Path

import polars as pl

from pipeline.boundary import SHAPES, Groups
from pipeline.publish.files import dump

YEAR = 2024
INTERIM = Path(f"data/interim/{YEAR}")
STATUS = Path("data/raw/ris_status")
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
    boundary = json.loads(gzip.decompress(SHAPES.read_bytes()))
    # 界圖的每塊圖形由哪些里組成；多數只有一個
    together = boundary["groups"]
    touching = defaultdict(set)
    for one, two in boundary["touch"]:
        touching[one].add(two)
        touching[two].add(one)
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
    for villages in together.values():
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
                u["why"] = "共用投票所" if station else "界圖無法分開"

        # 界圖上的每塊圖形屬於哪個單位
        areas_on_map = {c: index[c] for c in boundary["villages"] if c in index}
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
            "over": [c for c in boundary["overlay"] if c in index],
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
