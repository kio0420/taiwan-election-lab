"""把驗證過的資料整理成網站用的小檔案（apps/web/public/data/{年份}/）。"""

import csv
import gzip
import json
import shutil
import sys
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from multiprocessing import get_context
from pathlib import Path

import polars as pl

from pipeline.boundary import SHAPES
from pipeline.crosswalk import check
from pipeline.crosswalk.build import OUT as CROSSWALK
from pipeline.crosswalk.early import REDRAWN
from pipeline.elections import BASE, KINDS, YEARS, Year
from pipeline.publish import download, redraw, village
from pipeline.publish.files import dump
from pipeline.publish.topo import largest_part_centroid
from pipeline.validate import run
from pipeline.validate.run import Tables, load, of_kind

# 2024 年之後調整過的里，另有現在的圖形；代碼可能和 2024 年的里相同，所以加上字尾
NOW = "@2026"
WEB = Path("apps/web/public/data")
# 地圖顯示的選舉。代表與村里長各選舉區太小，地圖看不出意義，只解析不發布
SHOWN = [k for k in KINDS if not k.startswith(("rep_", "village_"))]


def boundary() -> dict:
    return json.loads(gzip.decompress(SHAPES.read_bytes()))


def features(shapes: dict[str, list], overlay: list[str] = ()) -> list[dict]:
    """與其他圖形重疊的排在最後，才會畫在上層。"""
    return [
        {
            "type": "Feature",
            "properties": {"code": code, "c": largest_part_centroid(shapes[code])},
            "geometry": {"type": "MultiPolygon", "coordinates": shapes[code]},
        }
        for code in sorted(shapes, key=lambda c: (c in overlay, c))
        if shapes[code]
    ]


def collection(items: list[dict]) -> dict:
    return {"type": "FeatureCollection", "features": items}


def add(total: dict, turnout: tuple[int, int, int, int], votes: dict[int, int]) -> None:
    for key, n in zip("ecvi", turnout, strict=True):
        total[key] += n
    for k, n in votes.items():
        total["r"][k] += n


def empty() -> dict:
    return {"e": 0, "c": 0, "v": 0, "i": 0, "r": defaultdict(int)}


def build_contest(year: Year, kind: str, t: Tables, web: Path) -> dict:
    turnout = of_kind(t["station_turnout"], year.year, kind).sort("station_id")
    results = of_kind(t["station_results"], year.year, kind)
    cands = of_kind(t["candidates"], year.year, kind).sort("candidate_id").to_dicts()
    places = {r["station_id"]: (r["name"], r["address"]) for r in t["stations"].to_dicts()}
    district = dict(t["contests"].select("contest_id", "district_name").iter_rows())
    list_seats: dict[int, int] = {}
    if kind == "ly_party":
        won = t["list_candidates"].filter("elected").group_by("party_id").len()
        list_seats = dict(won.iter_rows())

    deputies = {c["candidate_id"][:-1]: c["name"] for c in cands if c["is_deputy"]}
    heads = [c for c in cands if not c["is_deputy"]]
    index = {c["candidate_id"]: i for i, c in enumerate(heads)}
    scope = KINDS[kind][1]
    options = [
        {
            "no": c["number"],
            "name": "／".join(filter(None, [c["name"], deputies.get(c["candidate_id"])])),
            "party": c["party_id"],
            "district": None if scope == "nation" else district[c["contest_id"]],
            "seats": list_seats.get(c["party_id"], 0) if kind == "ly_party" else int(c["elected"]),
        }
        for c in heads
    ]

    votes: dict[str, dict[int, int]] = defaultdict(dict)
    for s, c, n in results.select("station_id", "candidate_id", "votes").iter_rows():
        if n:
            votes[s][index[c]] = n
    served: dict[str, list[str]] = defaultdict(list)
    method: dict[str, str] = {}
    for r in of_kind(t["station_villages"], year.year, kind).to_dicts():
        served[r["station_id"]].append(r["village_version_id"][:11])
        method[r["station_id"]] = r["method"]

    totals: dict[str, dict] = defaultdict(empty)
    stations: dict[str, list] = defaultdict(list)
    for r in turnout.to_dicts():
        s = r["station_id"]
        county = s[5:10]
        numbers = (r["eligible"], r["ballots_cast"], r["valid"], r["invalid"])
        for area in ("00000", county, r["town_code"]):
            add(totals[area], numbers, votes[s])
        place, address = places[s]
        stations[county].append(
            {
                "n": s[-4:],
                "p": place,
                "a": address,
                "t": r["town_code"],
                "g": served[s],
                "m": method[s] != "single",
                **dict(zip("ecvi", numbers, strict=True)),
                "r": votes[s],
            }
        )
    dump(web / f"results/{kind}.json", totals)
    for county, rows in stations.items():
        dump(web / f"results/{kind}/{county}.json", rows)

    # 投票日與當年其他縣市不同的縣市（2022 年嘉義市長；2009／2010 年直轄市以外的縣市）
    dates = {
        r["contest_id"].split("-")[2]: r["date"]
        for r in of_kind(t["contests"], year.year, kind)
        .join(t["elections"], on="election_id")
        .filter(pl.col("date") != year.date)
        .to_dicts()
    }
    return {"id": kind, "name": KINDS[kind][0], "scope": scope, "dates": dates, "options": options}


def build(number: int) -> tuple[str, list[str]]:
    """輸出一個年份的資料，回傳（摘要, 錯誤）。"""
    year = YEARS[number]
    t = load(year)
    web = WEB / str(number)
    contests = [build_contest(year, k, t, web) for k in SHOWN if k in year.folders]
    areas = dict(t["areas"].select("code", "name").iter_rows())
    villages = t["villages"].select("code", "name").sort("code").rows()
    layer = boundary()
    built, why = village_shapes(
        [c for c, _ in villages], None if number == BASE else successors(number), layer["groups"]
    )
    if number > BASE:  # 界圖就是這次選舉前兩天的版本，不必還原
        later = {code: f"{code}{NOW}" for code in layer["now"]}
        built, why = {c: [later.get(c, c)] for c, _ in villages}, {}
    redrawn = redrawn_villages(number)
    missing = []
    for code, name in villages:
        if code in redrawn:
            missing.append((code, name, "當年之後全區里界重編，界圖不是當年的里"))
        elif code in why:
            missing.append((code, name, why[code]))
    gone = {m[0] for m in missing}
    unsure = set() if number > BASE else set(layer["unsure"])
    dump(
        web / "meta.json",
        {
            "year": number,
            "contests": contests,
            "parties": dict(t["parties"].iter_rows()),
            "areas": areas,
            "noShape": sorted(gone),
            # 由哪些圖形組成；和自己的代碼相同時省略
            "shapes": {c: p for c, p in built.items() if c not in gone and p != [c]},
            "unsure": [c for c, p in built.items() if c not in gone and unsure & set(p)],
        },
    )
    by_county: dict[str, dict[str, str]] = defaultdict(dict)
    for code, name in villages:
        by_county[code[:5]][code] = name
    dump(web / "villages.json", by_county)

    path = Path(f"docs/village_geometry_exceptions_{number}.csv")
    with path.open("w", encoding="utf-8", newline="") as f:
        writer = csv.writer(f, lineterminator="\n")
        writer.writerow(["village_code", "county", "town", "village", "reason"])
        writer.writerows((c, areas[c[:5]], areas[c[:8]], n, why) for c, n, why in missing)
    summary = f"{number}：{len(villages)} 個村里，{len(missing)} 個沒有可用圖形 → {path}"
    return summary, check_files(web, number, t["station_turnout"])


def redrawn_villages(number: int) -> set[str]:
    """當年之後全區里界重編的村里：里名雖同，圖形已不是當年的範圍。"""
    with (CROSSWALK / "review.csv").open(encoding="utf-8") as f:
        return {
            r["from_id"][:11]
            for r in csv.DictReader(f)
            if int(r["from_year"]) >= number and REDRAWN in r["reason"]
        }


def successors(number: int) -> dict[str, set[str]]:
    """{當年的里: 對應到 2024 年的哪些里}，無法對應的不列。"""
    out: dict[str, set[str]] = defaultdict(set)
    with (CROSSWALK / "crosswalk_latest.csv").open(encoding="utf-8") as f:
        for r in csv.DictReader(f):
            if int(r["from_year"]) == number:
                out[r["from_id"][:11]].add(r["to_id"][:11])
    return out


def village_shapes(
    villages: list[str], after: dict[str, set[str]] | None, groups: dict[str, list[str]]
) -> tuple[dict[str, list[str]], dict[str, str]]:
    """（{里: 組成它的圖形}, {里: 沒有圖形的原因}）。

    當年的里剛好等於幾個 2024 年的里，才能用它們的圖形組成；只涵蓋一部分就不畫。
    after 是空的時，表示 2024 年自己。
    """
    after = after or {c: {c} for c in villages}
    before: dict[str, set[str]] = defaultdict(set)
    for old, new in after.items():
        for c in new:
            before[c].add(old)
    group_of = {c: g for g, members in groups.items() for c in members}
    shapes, why = {}, {}
    for code in villages:
        new = after.get(code)
        if not new:
            why[code] = "無法對應到 2024 年的村里"
        elif any(len(before[c]) > 1 for c in new):
            why[code] = "當年之後里界調整過，界圖不是當年的範圍"
        elif any(not set(groups[group_of[c]]) <= new for c in new if c in group_of):
            why[code] = "2024 年之後與鄰里重組，界圖無法分開"
        else:
            shapes[code] = sorted({group_of.get(c, c) for c in new})
    return shapes, why


def build_shapes() -> None:
    """各年份共用同一份界圖；每個里由哪些圖形組成，寫在各年份的 meta.json。"""
    layer = boundary()
    dump(WEB / "geo/counties.json", collection(features(layer["counties"])))
    layer["villages"] |= {f"{c}{NOW}": shape for c, shape in layer["now"].items()}
    for level in ("towns", "villages"):
        by_county: dict[str, dict] = defaultdict(dict)
        for code, shape in layer[level].items():
            by_county[code[:5]][code] = shape
        for county, shapes in by_county.items():
            items = features(shapes, layer["overlay"])
            dump(WEB / f"geo/{level}/{county}.json", collection(items))


def tally(rows: list[dict]) -> dict:
    total = empty()
    for r in rows:
        add(total, tuple(r[k] for k in "ecvi"), r["r"])
    return total


def check_files(web: Path, year: int, turnout: pl.DataFrame) -> list[str]:
    """重讀寫出的檔案：投票所 → 鄉鎮 → 縣市 → 全國逐層加總，並與驗證過的資料比對。"""
    errors = []
    for index in sorted(web.glob("results/*.json")):
        kind = index.stem
        areas = json.loads(index.read_text("utf-8"))
        everything = []
        for path in sorted((web / f"results/{kind}").glob("*.json")):
            rows = json.loads(path.read_text("utf-8"))
            everything += rows
            by_town = defaultdict(list)
            for r in rows:
                by_town[r["t"]].append(r)
                if sum(r["r"].values()) != r["v"] or r["v"] + r["i"] != r["c"]:
                    errors.append(f"{year} {kind} {path.stem} 投票所 {r['n']} 票數不符")
            for code, group in [(path.stem, rows), *by_town.items()]:
                if tally(group) != areas.pop(code, None):
                    errors.append(f"{year} {kind} {code} 加總不符")
        nation = tally(everything)
        if nation != areas.pop("00000", None):
            errors.append(f"{year} {kind} 全國加總不符")
        if areas:
            errors.append(f"{year} {kind} 有地區沒有投票所：{sorted(areas)}")
        source = of_kind(turnout, year, kind)
        columns = ("eligible", "ballots_cast", "valid", "invalid")
        if [nation[k] for k in "ecvi"] != [source[c].sum() for c in columns]:
            errors.append(f"{year} {kind} 與驗證過的資料不符")
    return errors


def main() -> int:
    if run.main(list(YEARS)):
        print("驗證未通過，停止發布。", file=sys.stderr)
        return 1
    if check.main():
        print("對應表檢查未通過，停止發布。", file=sys.stderr)
        return 1
    if WEB.exists():
        shutil.rmtree(WEB)
    errors = []
    # Polars 已開執行緒，用 fork 複製程序會卡死
    with ProcessPoolExecutor(max_workers=3, mp_context=get_context("spawn")) as pool:
        shapes = pool.submit(build_shapes)
        for summary, found in pool.map(build, YEARS):
            print(summary)
            errors += found
        shapes.result()
        # 票數多的年份先做，三個程序的工作量比較平均
        release = download.version()
        packs = [str(y) for y in sorted(YEARS, reverse=True)] + [download.CROSS]
        jobs = [pool.submit(download.build, p, release, WEB / "download") for p in packs]
        done = [j.result() for j in jobs]
    download.write_index(WEB, release, [pack for pack, _ in done])
    errors += [e for _, found in done for e in found]
    errors += village.main(WEB)
    errors += redraw.main(WEB)
    if errors:
        print("\n".join(errors[:20]), file=sys.stderr)
        return 1
    print("網站檔案從投票所加總到全國：零誤差；檔案頁換算前後票數相同")
    size = {k: sum(p.stat().st_size for p in WEB.rglob(k)) / 1e6 for k in ("*.json", "*.zip")}
    print(f"網站資料 {size['*.json']:.1f} MB，下載檔 {size['*.zip']:.1f} MB，版本 {release}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
