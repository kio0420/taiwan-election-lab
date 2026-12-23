"""盤點中選會 votedata：每個資料夾有哪些層級，以及檔案內部加總是否一致。

這是盤點工具，不是正式解析器；只讀檔、不修正任何數字。
"""

import csv
import re
import sys
from collections import Counter, defaultdict
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

VOTEDATA = Path("data/raw/cec/votedata/votedata/votedata/voteData")
OUT = Path("docs/cec_inventory.csv")
LEVELS = ("station", "village", "town", "district", "county", "nation")
MAIN_FILE = re.compile(r"(elbase|elprof|elctks|elcand)(_[TP]\d)?\.csv")

Key = tuple[str, ...]


def clean(cell: str) -> str:
    """去掉空白，以及 2009–2014 年檔案中代碼前的撇號。"""
    return cell.strip().lstrip("'").strip()


def read(path: Path) -> list[list[str]]:
    with path.open(encoding="utf-8-sig", newline="") as f:
        return [[clean(c) for c in row] for row in csv.reader(f) if row]


def is_zero(code: str) -> bool:
    return not code.strip("0")


def level(key: Key) -> str:
    prv, _city, area, town, village, box = key[:6]
    if not is_zero(box):
        return "station"
    if not is_zero(village):
        return "village"
    if not is_zero(town):
        return "town"
    if not is_zero(area):
        return "district"
    return "nation" if is_zero(prv) else "county"


def scope(key: Key, lv: str) -> Key:
    """彙總列所代表的範圍。縣市列的選區代碼各年不一致（00 或 01），所以不納入比對。"""
    prv, city, area, town, village = key[:5]
    if lv == "town" and is_zero(area):  # 鄉鎮內有多個選區時，選區 00 代表整個鄉鎮
        return ("whole_town", prv, city, town)
    return {
        "village": (lv, prv, city, area, town, village),
        "town": (lv, prv, city, area, town),
        "district": (lv, prv, city, area),
        "county": (lv, prv, city),
        "nation": (lv,),
    }[lv]


def rollup_mismatches(rows: dict[Key, int]) -> Counter[str]:
    """投票所加總後，與檔案自帶的彙總列比對。key 第 7 欄起（號次）視為分組。"""
    sums: dict[Key, int] = defaultdict(int)
    for key, value in rows.items():
        if level(key) == "station":
            whole_town = key[:2] + ("00",) + key[3:6]
            for target in {*(scope(key, lv) for lv in LEVELS[1:]), scope(whole_town, "town")}:
                sums[target + key[6:]] += value
    bad: Counter[str] = Counter()
    if sums:
        for key, value in rows.items():
            lv = level(key)
            if lv != "station" and sums.get(scope(key, lv) + key[6:], 0) != value:
                bad[lv] += 1
    return bad


def profile(folder: Path) -> dict[str, object]:
    files = {m[1]: p for p in sorted(folder.iterdir()) if (m := MAIN_FILE.fullmatch(p.name))}
    prof = {tuple(r[:6]): [int(x) for x in r[6:10]] for r in read(files["elprof"])}
    votes = {tuple(r[:7]): int(r[7]) for r in read(files["elctks"])}
    names = {(r[0], r[1], r[3], r[4]): r[5] for r in read(files["elbase"])}

    levels = Counter(map(level, prof))
    vote_levels = Counter(map(level, votes))
    by_key: dict[Key, int] = defaultdict(int)
    for key, n in votes.items():
        by_key[key[:6]] += n

    stations = [k for k in prof if level(k) == "station"]
    return {
        "folder": folder.relative_to(VOTEDATA).as_posix(),
        "lowest_vote_level": next(lv for lv in LEVELS if vote_levels[lv]),
        "counties": levels["county"],
        "villages": levels["village"],
        "stations": levels["station"],
        "multi_village_stations": sum(
            "、" in names.get((k[0], k[1], k[3], k[4]), "") for k in stations
        ),
        "station_without_votes": sum(k not in by_key for k in stations),
        "valid_plus_invalid_ne_cast": sum(v + i != c for v, i, c, _ in prof.values()),
        "cast_gt_eligible": sum(c > e for _, _, c, e in prof.values()),
        "candidate_sum_ne_valid": sum(k in by_key and by_key[k] != v[0] for k, v in prof.items()),
        "rollup_votes": sum(rollup_mismatches(votes).values()),
        "rollup_valid": sum(rollup_mismatches({k: v[0] for k, v in prof.items()}).values()),
        "rollup_eligible": sum(rollup_mismatches({k: v[3] for k, v in prof.items()}).values()),
        "private_use_names": sum(
            any("\ue000" <= c <= "\uf8ff" for c in name) for name in set(names.values())
        ),
    }


def main() -> int:
    folders = sorted({p.parent for p in VOTEDATA.rglob("elprof*.csv")})
    if not folders:
        print("找不到票數檔，請先執行 pipeline.fetch.download", file=sys.stderr)
        return 1
    with ProcessPoolExecutor() as pool:
        rows = list(pool.map(profile, folders))
    with OUT.open("w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, rows[0].keys(), lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)
    print(f"{len(rows)} 個資料夾 → {OUT}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
