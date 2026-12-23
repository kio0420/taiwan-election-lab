"""解析 2024 總統與立委得票檔，輸出 data/interim/2024/*.parquet。

只取投票所列；檔案自帶的彙總列留給驗證使用。每列都保留原始檔名與列號。
"""

import csv
import re
from pathlib import Path

import polars as pl

SOURCE = Path("data/raw/cec/votedata/votedata/votedata/voteData/2024總統立委")
ADDRESSES = Path("data/raw/cec/stations_2024.csv")
PUA_MAP = Path("data/pua_map.csv")
OUT = Path("data/interim/2024")

YEAR = "2024"
DATE = "2024-01-13"
SOURCE_ID = "data.gov.tw/13119"
ELECTIONS = {
    # 資料夾: (選舉種類, 名稱, 應選名額；None 表示依選區)
    "總統": ("president", "第16任總統副總統選舉", 1),
    "區域立委": ("ly_district", "第11屆立法委員選舉（區域）", None),
    "平地立委": ("ly_lowland", "第11屆立法委員選舉（平地原住民）", 3),
    "山地立委": ("ly_highland", "第11屆立法委員選舉（山地原住民）", 3),
    "不分區政黨": ("ly_party", "第11屆立法委員選舉（不分區）", 34),
}

NOT_COUNTIES = {"00000", "09000", "10000"}  # 全國、福建省、臺灣省

Row = list[str]


def read_rows(path: Path) -> list[tuple[int, Row]]:
    """回傳（列號, 欄位）。列號從 1 起算。"""
    with path.open(encoding="utf-8-sig", newline="") as f:
        reader = csv.reader(f)
        return [(reader.line_num, [c.strip() for c in row]) for row in reader if row]


def load_pua(path: Path = PUA_MAP, election: str = YEAR) -> dict[int, str]:
    with path.open(encoding="utf-8", newline="") as f:
        return {
            int(r["codepoint"][2:], 16): r["char"]
            for r in csv.DictReader(f)
            if r["election"] == election
        }


def fix_name(name: str, pua: dict[int, str]) -> str:
    fixed = name.translate(pua)
    if re.search("[\ue000-\uf8ff]", fixed):
        raise ValueError(f"私用區字元沒有對照：{name!r}")
    return fixed


def is_station(row: Row) -> bool:
    return bool(row[5].strip("0"))


def contest_id(kind: str, row: Row) -> str:
    """區域立委依縣市＋選區分；其他種類全國為同一選舉區。"""
    if kind == "ly_district":
        return f"{YEAR}-{kind}-{row[0]}{row[1]}-{row[2]}"
    return f"{YEAR}-{kind}"


def station_id(row: Row) -> str:
    return f"{YEAR}-{row[0]}{row[1]}-{row[5]}"


def village_code(row: Row) -> str:
    """戶政 11 碼：省市 2＋縣市 3＋鄉鎮 3＋村里 3。"""
    if not re.fullmatch(r"0\d{3}", row[4]):
        raise ValueError(f"不是單一村里代碼：{row[:5]}")
    return row[0] + row[1] + row[3] + row[4][1:]


def expand_villages(row: Row, name: str, town: dict[str, str]) -> tuple[list[str], str]:
    """投票所服務的村里代碼與對應方式。town 是該鄉鎮的 {村里名: 代碼}。"""
    if "、" not in name:
        return [village_code(row)], "single"
    if name.startswith("各里"):
        return sorted(town.values()), "whole_town"
    missing = [n for n in name.split("、") if n not in town]
    if missing:
        raise ValueError(f"合併投票所的村里對不到代碼：{row[:5]} {missing}")
    return [town[n] for n in name.split("、")], "listed"


def parse(source: Path = SOURCE) -> dict[str, pl.DataFrame]:
    pua = load_pua()
    t: dict[str, list[dict]] = {
        k: []
        for k in (
            "elections contests candidates parties list_candidates areas villages "
            "station_results station_turnout station_villages"
        ).split()
    }
    parties: dict[int, str] = {}
    villages: dict[str, dict] = {}
    areas: dict[str, dict] = {}

    for folder, (kind, title, seats) in ELECTIONS.items():
        election = f"{YEAR}-{kind}"

        def src(name: str, line: int, folder: str = folder) -> dict:
            return {"src_file": f"{source.name}/{folder}/{name}", "src_line": line}

        t["elections"].append(
            {
                "election_id": election,
                "date": DATE,
                "type": kind,
                "name": title,
                "source_id": SOURCE_ID,
            }
        )
        for _, r in read_rows(source / folder / "elpaty.csv"):
            parties[int(r[0])] = r[1]

        # 行政區
        names: dict[tuple[str, ...], str] = {}
        towns: dict[tuple[str, ...], dict[str, str]] = {}
        district_names: dict[str, str] = {}
        for line, r in read_rows(source / folder / "elbase.csv"):
            name = fix_name(r[5], pua)
            key = (r[0], r[1], r[3], r[4])
            names[key] = name
            if r[4].strip("0"):
                if "、" in name:
                    continue
                code = village_code(r)
                towns.setdefault(key[:3], {})[name] = code
                villages.setdefault(
                    code,
                    {
                        "village_version_id": f"{code}@{DATE}",
                        "code": code,
                        "name": name,
                        "town_code": code[:8],
                        "valid_from": None,
                        "valid_to": None,
                        **src("elbase.csv", line),
                    },
                )
            elif r[3].strip("0"):
                areas[r[0] + r[1] + r[3]] = {"level": "town", "name": name}
            elif r[2].strip("0"):
                district_names[contest_id(kind, r)] = name
            elif r[0] + r[1] not in NOT_COUNTIES:
                areas[r[0] + r[1]] = {"level": "county", "name": name}

        # 候選人；政黨票的「候選人」就是政黨
        contests: dict[str, int] = {}
        for line, r in read_rows(source / folder / "elcand.csv"):
            contest = contest_id(kind, r)
            contests[contest] = seats or 1
            deputy = r[15] == "Y"
            t["candidates"].append(
                {
                    "candidate_id": f"{contest}-{int(r[5]):02d}" + ("v" if deputy else ""),
                    "contest_id": contest,
                    "number": int(r[5]),
                    "name": r[6],
                    "party_id": int(r[7]),
                    "is_deputy": deputy,
                    # 政黨票的當選名額在 list_candidates
                    "elected": None if kind == "ly_party" else r[14] in ("*", "!"),
                    **src("elcand.csv", line),
                }
            )
        t["contests"] += [
            {
                "contest_id": c,
                "election_id": election,
                "district_name": district_names.get(c, "全國"),
                "seats": n,
            }
            for c, n in contests.items()
        ]
        if kind == "ly_party":
            for line, r in read_rows(source / folder / "elrepm.csv"):
                t["list_candidates"].append(
                    {
                        "contest_id": election,
                        "party_id": int(r[0]),
                        "rank": int(r[1]),
                        "name": r[2],
                        "elected": r[9] in ("*", "!"),
                        **src("elrepm.csv", line),
                    }
                )

        # 投票所
        for line, r in read_rows(source / folder / "elprof.csv"):
            if not is_station(r):
                continue
            contest, station = contest_id(kind, r), station_id(r)
            valid, invalid, cast, eligible = map(int, r[6:10])
            t["station_turnout"].append(
                {
                    "station_id": station,
                    "contest_id": contest,
                    "town_code": r[0] + r[1] + r[3],
                    "eligible": eligible,
                    "ballots_cast": cast,
                    "valid": valid,
                    "invalid": invalid,
                    **src("elprof.csv", line),
                }
            )
            town = towns[(r[0], r[1], r[3])]
            codes, method = expand_villages(r, names[(r[0], r[1], r[3], r[4])], town)
            t["station_villages"] += [
                {
                    "station_id": station,
                    "contest_id": contest,
                    "village_version_id": f"{code}@{DATE}",
                    "method": method,
                }
                for code in codes
            ]
        for line, r in read_rows(source / folder / "elctks.csv"):
            if is_station(r):
                contest = contest_id(kind, r)
                t["station_results"].append(
                    {
                        "station_id": station_id(r),
                        "contest_id": contest,
                        "candidate_id": f"{contest}-{int(r[6]):02d}",
                        "votes": int(r[7]),
                        **src("elctks.csv", line),
                    }
                )

    used = {c["party_id"] for c in t["candidates"]}
    t["parties"] = [{"party_id": k, "name": v} for k, v in sorted(parties.items()) if k in used]
    t["villages"] = [villages[k] for k in sorted(villages)]
    t["areas"] = [{"code": k, **v} for k, v in sorted(areas.items())]
    frames = {k: pl.DataFrame(v, infer_schema_length=None) for k, v in t.items()}
    frames["stations"] = parse_addresses(frames["areas"])
    return frames


def parse_addresses(areas: pl.DataFrame, path: Path = ADDRESSES) -> pl.DataFrame:
    county = {
        n: c for c, lv, n in areas.select("code", "level", "name").iter_rows() if lv == "county"
    }
    return pl.DataFrame(
        [
            {
                "station_id": f"{YEAR}-{county[r[0]]}-{r[1].zfill(4)}",
                "name": r[2],
                "address": r[3],
                "src_file": path.name,
                "src_line": line,
            }
            for line, r in read_rows(path)[1:]
        ]
    )


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    for name, frame in parse().items():
        frame.write_parquet(OUT / f"{name}.parquet")
        print(f"{name:17} {frame.height:>8,} 列")


if __name__ == "__main__":
    main()
