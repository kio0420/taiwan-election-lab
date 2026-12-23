"""把驗證過的 2024 資料整理成網站用的小檔案（apps/web/public/data/）。"""

import csv
import json
import shutil
import sys
from collections import defaultdict
from pathlib import Path

import polars as pl

from pipeline.parse.cec_2024 import OUT as SOURCE
from pipeline.publish.topo import decode_arcs, largest_part_centroid, polygons
from pipeline.validate import run_2024

ATLAS = Path("data/raw/atlas")
WEB = Path("apps/web/public/data")
EXCEPTIONS = Path("docs/village_geometry_exceptions_2024.csv")
NAMES = {
    "president": "總統",
    "ly_party": "立委：政黨票",
    "ly_district": "立委：區域",
    "ly_lowland": "立委：平地原住民",
    "ly_highland": "立委：山地原住民",
}


def dump(path: Path, data: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), "utf-8")


def features(name: str, code_key: str) -> dict[str, dict]:
    topo = json.loads((ATLAS / f"{name}-10t.json").read_text("utf-8"))
    arcs = decode_arcs(topo)
    out = {}
    for g in topo["objects"][name]["geometries"]:
        coords = polygons(arcs, g)
        code = g["properties"][code_key]
        if not coords or not code:
            continue
        if code in out:  # 同一代碼有多筆圖形時合併
            coords = out[code]["geometry"]["coordinates"] + coords
        out[code] = {
            "type": "Feature",
            "properties": {"code": code, "c": largest_part_centroid(coords)},
            "geometry": {"type": "MultiPolygon", "coordinates": coords},
        }
    return out


def collection(items: list[dict]) -> dict:
    return {"type": "FeatureCollection", "features": items}


def add(total: dict, turnout: tuple[int, int, int, int], votes: dict[int, int]) -> None:
    for key, n in zip("ecvi", turnout, strict=True):
        total[key] += n
    for k, n in votes.items():
        total["r"][k] += n


def empty() -> dict:
    return {"e": 0, "c": 0, "v": 0, "i": 0, "r": defaultdict(int)}


def build(t: dict[str, pl.DataFrame]) -> None:
    turnout, results = t["station_turnout"], t["station_results"]
    places = {r["station_id"]: (r["name"], r["address"]) for r in t["stations"].to_dicts()}
    list_seats = dict(t["list_candidates"].filter("elected").group_by("party_id").len().iter_rows())
    district = dict(t["contests"].select("contest_id", "district_name").iter_rows())

    contests = []
    for kind, name in NAMES.items():
        prefix = pl.col("contest_id").str.starts_with(f"2024-{kind}")
        cands = t["candidates"].filter(prefix).sort("candidate_id").to_dicts()
        deputies = {c["candidate_id"][:-1]: c["name"] for c in cands if c["is_deputy"]}
        heads = [c for c in cands if not c["is_deputy"]]
        index = {c["candidate_id"]: i for i, c in enumerate(heads)}
        contests.append(
            {
                "id": kind,
                "name": name,
                "options": [
                    {
                        "no": c["number"],
                        "name": "／".join(
                            filter(None, [c["name"], deputies.get(c["candidate_id"])])
                        ),
                        "party": c["party_id"],
                        "district": district[c["contest_id"]] if kind == "ly_district" else None,
                        "seats": list_seats.get(c["party_id"], 0)
                        if kind == "ly_party"
                        else int(c["elected"]),
                    }
                    for c in heads
                ],
            }
        )

        votes: dict[str, dict[int, int]] = defaultdict(dict)
        for s, c, n in (
            results.filter(prefix).select("station_id", "candidate_id", "votes").iter_rows()
        ):
            if n:
                votes[s][index[c]] = n
        served: dict[str, list[str]] = defaultdict(list)
        method: dict[str, str] = {}
        for r in t["station_villages"].filter(prefix).to_dicts():
            served[r["station_id"]].append(r["village_version_id"][:11])
            method[r["station_id"]] = r["method"]

        totals: dict[str, dict] = defaultdict(empty)
        stations: dict[str, list] = defaultdict(list)
        for r in turnout.filter(prefix).sort("station_id").to_dicts():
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
        dump(WEB / f"results/{kind}.json", totals)
        for county, rows in stations.items():
            dump(WEB / f"results/{kind}/{county}.json", rows)

    villages = t["villages"].select("code", "name").sort("code").rows()
    dump(
        WEB / "meta.json",
        {
            "contests": contests,
            "parties": dict(t["parties"].iter_rows()),
            "areas": dict(t["areas"].select("code", "name").iter_rows()),
        },
    )
    by_county: dict[str, dict[str, str]] = defaultdict(dict)
    for code, name in villages:
        by_county[code[:5]][code] = name
    dump(WEB / "villages.json", by_county)

    dump(WEB / "geo/counties.json", collection(list(features("counties", "COUNTYCODE").values())))
    shapes = features("villages", "VILLCODE")
    towns = features("towns", "TOWNCODE")
    for county, names in by_county.items():
        dump(
            WEB / f"geo/towns/{county}.json",
            collection([f for code, f in towns.items() if code.startswith(county)]),
        )
        dump(
            WEB / f"geo/villages/{county}.json",
            collection([shapes[c] for c in names if c in shapes]),
        )
    areas = dict(t["areas"].select("code", "name").iter_rows())
    missing = [(c, areas[c[:5]], areas[c[:8]], n) for c, n in villages if c not in shapes]
    with EXCEPTIONS.open("w", encoding="utf-8", newline="") as f:
        writer = csv.writer(f, lineterminator="\n")
        writer.writerow(["village_code", "county", "town", "village"])
        writer.writerows(missing)
    print(f"{len(villages)} 個村里，{len(missing)} 個沒有圖形 → {EXCEPTIONS}")


def tally(rows: list[dict]) -> dict:
    total = empty()
    for r in rows:
        add(total, tuple(r[k] for k in "ecvi"), r["r"])
    return total


def check_files(web: Path, turnout: pl.DataFrame) -> list[str]:
    """重讀寫出的檔案：投票所 → 鄉鎮 → 縣市 → 全國逐層加總，並與驗證過的資料比對。"""
    errors = []
    for kind in NAMES:
        areas = json.loads((web / f"results/{kind}.json").read_text("utf-8"))
        everything = []
        for path in sorted((web / f"results/{kind}").glob("*.json")):
            rows = json.loads(path.read_text("utf-8"))
            everything += rows
            by_town = defaultdict(list)
            for r in rows:
                by_town[r["t"]].append(r)
                if sum(r["r"].values()) != r["v"] or r["v"] + r["i"] != r["c"]:
                    errors.append(f"{kind} {path.stem} 投票所 {r['n']} 票數不符")
            for code, group in [(path.stem, rows), *by_town.items()]:
                if tally(group) != areas.pop(code, None):
                    errors.append(f"{kind} {code} 加總不符")
        nation = tally(everything)
        if nation != areas.pop("00000", None):
            errors.append(f"{kind} 全國加總不符")
        if areas:
            errors.append(f"{kind} 有地區沒有投票所：{sorted(areas)}")
        source = turnout.filter(pl.col("contest_id").str.starts_with(f"2024-{kind}"))
        columns = ("eligible", "ballots_cast", "valid", "invalid")
        if [nation[k] for k in "ecvi"] != [source[c].sum() for c in columns]:
            errors.append(f"{kind} 與驗證過的資料不符")
    return errors


def main() -> int:
    if run_2024.main():
        print("驗證未通過，停止發布。", file=sys.stderr)
        return 1
    if WEB.exists():
        shutil.rmtree(WEB)
    tables = {p.stem: pl.read_parquet(p) for p in SOURCE.glob("*.parquet")}
    build(tables)
    if errors := check_files(WEB, tables["station_turnout"]):
        print("\n".join(errors[:20]), file=sys.stderr)
        return 1
    print("網站檔案從投票所加總到全國：零誤差")
    size = sum(p.stat().st_size for p in WEB.rglob("*.json"))
    print(f"網站資料共 {size / 1e6:.1f} MB")
    return 0


if __name__ == "__main__":
    sys.exit(main())
