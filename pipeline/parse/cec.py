"""解析 2014 年以後的得票檔，輸出 data/interim/{年份}/*.parquet。

只取投票所列；檔案自帶的彙總列留給驗證使用。每列都保留原始檔名與列號。
"""

import csv
import re
import sys
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import polars as pl

from pipeline.elections import CEC, KINDS, SEATS, YEARS, Year

ADDRESSES = {
    2014: Path("data/raw/cec/stations_2014.csv"),
    2024: Path("data/raw/cec/stations_2024.csv"),
}
PUA_MAP = Path("data/pua_map.csv")
SUPPLEMENT = Path("data/village_code_supplement.csv")
SOURCE_ID = "data.gov.tw/13119"
PRIVATE_USE = re.compile("[\ue000-\uf8ff]")
UNKNOWN_CHAR = "〓"  # 罕用字查不到對應時的缺字符號
NOT_COUNTIES = {"00000", "09000", "10000"}  # 全國、福建省、臺灣省
RERUN = CEC / "2022年_嘉義市長重行選舉"
RERUN_DATE = "2022-12-18"

ELECTED = ("*", "!")  # 當選；因婦女保障名額當選。「?」是同票待抽籤，結果不在檔案內

Row = list[str]
Rows = list[tuple[int, Row]]


def read_rows(path: Path) -> Rows:
    """回傳（列號, 欄位）。列號從 1 起算。2014 年的代碼前有撇號。"""
    with path.open(encoding="utf-8-sig", newline="") as f:
        reader = csv.reader(f)
        return [
            (reader.line_num, [c.strip().lstrip("'").strip() for c in row]) for row in reader if row
        ]


def table(folder: Path, name: str) -> Path:
    """2016 年的檔名帶有 _T1 之類的後綴。"""
    paths = [p for p in folder.glob("*.csv") if p.stem.split("_")[0] == name]
    if len(paths) != 1:
        raise ValueError(f"{folder} 應有一個 {name}，找到 {len(paths)} 個")
    return paths[0]


def load_pua(year: int, path: Path = PUA_MAP) -> dict[int, str]:
    with path.open(encoding="utf-8", newline="") as f:
        return {
            int(r["codepoint"][2:], 16): r["char"]
            for r in csv.DictReader(f)
            if r["election"] == str(year)
        }


def fix_name(name: str, pua: dict[int, str]) -> str:
    fixed = name.translate(pua)
    if PRIVATE_USE.search(fixed):
        raise ValueError(f"私用區字元沒有對照：{name!r}")
    return fixed


def is_station(row: Row) -> bool:
    return bool(row[5].strip("0"))


def contest_id(year: int, kind: str, row: Row) -> str:
    """選舉區代碼：縣市、鄉鎮、選區、村里依選舉種類取需要的部分。"""
    county, area, town = row[0] + row[1], row[2], row[3]
    match KINDS[kind][1]:
        case "nation":
            return f"{year}-{kind}"
        case "county":
            return f"{year}-{kind}-{county}"
        case "area":
            return f"{year}-{kind}-{county}-{area}"
        case "town":
            return f"{year}-{kind}-{county}{town}"
        case "town_area":
            return f"{year}-{kind}-{county}{town}-{area}"
        case "village":
            return f"{year}-{kind}-{village_code(row)}"
    raise ValueError(kind)


def station_id(year: int, row: Row) -> str:
    return f"{year}-{row[0]}{row[1]}-{row[5].zfill(4)}"


def village_code(row: Row) -> str:
    """戶政 11 碼：省市 2＋縣市 3＋鄉鎮 3＋村里 3。"""
    if not re.fullmatch(r"0\d{3}", row[4]):
        raise ValueError(f"不是單一村里代碼：{row[:5]}")
    return row[0] + row[1] + row[3] + row[4][1:]


def expand_villages(row: Row, name: str, town: dict[str, str]) -> tuple[list[str], str]:
    """投票所服務的村里代碼與對應方式。town 是該鄉鎮的 {村里名: 代碼}。"""
    if "、" not in name:
        return [village_code(row)], "single"
    if "各里" in name:
        return sorted(town.values()), "whole_town"
    missing = [n for n in name.split("、") if n not in town]
    if missing:
        raise ValueError(f"合併投票所的村里對不到代碼：{row[:5]} {missing}")
    return [town[n] for n in name.split("、")], "listed"


def recode_2016(source: Path) -> dict[tuple[str, ...], Row]:
    """2016 old/ 資料夾的舊行政區代碼轉新代碼：(舊縣市碼, 投票所) → 新代碼 5 欄。

    兩份總統票的投票所編號、行政區名稱與票數完全相同，以此為橋樑。
    """
    old, new = source / "old/總統", source / "總統"

    def names(folder: Path) -> dict[tuple[str, ...], str]:
        return {tuple(r[:5]): r[5] for _, r in read_rows(table(folder, "elbase"))}

    old_names, new_names = names(old), names(new)
    county = {v: k[:2] for k, v in new_names.items() if not k[2].strip("0") and not k[3].strip("0")}
    targets = {
        (*r[:2], r[5]): (r[:5], r[6:10])
        for _, r in read_rows(table(new, "elprof"))
        if is_station(r)
    }
    out = {}
    for _, r in read_rows(table(old, "elprof")):
        if not is_station(r):
            continue
        key = county[old_names[(r[0], r[1], "00", "000", "0000")]]
        codes, numbers = targets[(*key, r[5])]
        here = old_names[(r[0], r[1], "00", r[3], r[4])]
        there = new_names[(codes[0], codes[1], "00", codes[3], codes[4])]
        if numbers != r[6:10] or here != there:
            raise ValueError(f"2016 新舊資料夾的投票所不同：{r} {codes}")
        out[(r[0], r[1], r[5])] = codes
    if len(out) != len(targets):
        raise ValueError("2016 新舊資料夾的投票所數不同")
    return out


def rerun_rows(towns: dict[str, dict[str, str]]) -> tuple[Rows, Rows, Rows]:
    """嘉義市長重行選舉的格式不同，轉成一般的候選人、概況、得票列。"""
    names = {"東區": "10020010", "西區": "10020020"}
    party = {"中國國民黨": "1", "民主進步黨": "16", "無": "999"}
    cands = [
        (line, ["10", "020", "00", "000", "0000", r[0], r[1], party[r[2]], *[""] * 8])
        for line, r in read_rows(RERUN / "cand.csv")[1:]
    ]
    prof, votes = [], []
    for line, r in read_rows(RERUN / "prof.csv")[1:]:
        town = names[r[0]]
        code = ["10", "020", "00", town[5:], "0" + towns[town][r[1]][8:], r[2]]
        n = len(cands)
        valid, invalid, cast = r[3 + n : 6 + n]
        prof.append((line, [*code, valid, invalid, cast, r[9 + n]]))
        votes += [(line, [*code, str(i + 1), r[3 + i]]) for i in range(n)]
    total = defaultdict(int)
    for _, r in votes:
        total[r[6]] += int(r[7])
    winner = max(total, key=total.__getitem__)  # 檔案沒有當選註記；驗證時與官網核對
    for _, r in cands:
        r[14] = "*" if r[5] == winner else ""
    return cands, prof, votes


class Parser:
    def __init__(self, year: Year):
        self.year = year
        self.pua = load_pua(year.year)
        self.t: dict[str, list[dict]] = defaultdict(list)
        self.parties: dict[int, str] = {}
        self.villages: dict[str, dict] = {}
        self.areas: dict[str, dict] = {}
        self.towns: dict[str, dict[str, str]] = defaultdict(dict)
        self.unknown: list[dict] = []

    def src(self, path: Path, line: int) -> dict:
        base = RERUN.parent if path.is_relative_to(RERUN) else self.year.source.parent
        return {"src_file": path.relative_to(base).as_posix(), "src_line": line}

    def person(self, name: str, src: dict) -> str:
        """人名與地址的罕用字查不到依據時，以 〓 表示並登記，不猜字。"""
        fixed = name.translate(self.pua)
        for char in PRIVATE_USE.findall(fixed):
            self.unknown.append(
                {
                    "codepoint": f"U+{ord(char):04X}",
                    "text": PRIVATE_USE.sub(UNKNOWN_CHAR, fixed),
                    **src,
                }
            )
        return PRIVATE_USE.sub(UNKNOWN_CHAR, fixed)

    def add_village(self, code: str, name: str, src: dict) -> None:
        known = self.villages.setdefault(
            code,
            {
                "village_version_id": f"{code}@{self.year.date}",
                "code": code,
                "name": name,
                "town_code": code[:8],
                "valid_from": None,
                "valid_to": None,
                **src,
            },
        )
        if known["name"] != name or self.towns[code[:8]].setdefault(name, code) != code:
            raise ValueError(f"村里代碼與名稱不是一對一：{code} {name} {known['name']}")

    def read_base(self, folder: Path) -> dict[tuple[str, ...], str]:
        """登記行政區，回傳 {(省市, 縣市, 選區, 鄉鎮, 村里): 名稱}。"""
        path = table(folder, "elbase")
        names = {}
        for line, r in read_rows(path):
            name = fix_name(r[5], self.pua)
            names[tuple(r[:5])] = name
            county, town = r[0] + r[1], r[3]
            if r[4].strip("0"):
                if "、" not in name:
                    self.add_village(village_code(r), name, self.src(path, line))
            elif town.strip("0"):
                # 代表的選舉區列名稱是「竹北市第01選舉區」，不是鄉鎮名
                if not r[2].strip("0") or "選" not in name:
                    self.areas[county + town] = {"level": "town", "name": name}
            elif not r[2].strip("0") and county not in NOT_COUNTIES:
                self.areas[county] = {"level": "county", "name": name}
        return names

    def add_contests(self, kind: str, folder_names: dict, path: Path, rows: Rows) -> None:
        for line, r in rows:
            contest = contest_id(self.year.year, kind, r)
            if contest not in self.contests:
                self.contests[contest] = {
                    "contest_id": contest,
                    "election_id": f"{self.year.year}-{kind}",
                    "district_name": self.district_name(kind, r, folder_names),
                    "seats": SEATS.get(kind),
                }
            mark, deputy = r[14], r[15] == "Y"
            src = self.src(path, line)
            self.t["candidates"].append(
                {
                    "candidate_id": f"{contest}-{int(r[5]):02d}" + ("v" if deputy else ""),
                    "contest_id": contest,
                    "number": int(r[5]),
                    "name": self.person(r[6], src),
                    "party_id": int(r[7]),
                    "is_deputy": deputy,
                    # 政黨票的當選名額在 list_candidates；同票待抽籤（?）的結果不明
                    "elected": None if kind == "ly_party" or mark == "?" else mark in ELECTED,
                    **src,
                }
            )

    def district_name(self, kind: str, r: Row, names: dict[tuple[str, ...], str]) -> str:
        county, town = r[0] + r[1], r[0] + r[1] + r[3]
        match KINDS[kind][1]:
            case "nation":
                return "全國"
            case "county":
                return self.areas[county]["name"]
            case "town":
                return self.areas[county]["name"] + self.areas[town]["name"]
            case "village":
                code = village_code(r)
                return self.areas[town]["name"] + self.villages[code]["name"]
        # 各年 elbase 的選舉區名稱寫法不同，統一由代碼組成
        place = self.areas[county]["name"]
        if KINDS[kind][1] == "town_area":
            place += self.areas[town]["name"]
        return f"{place}第{r[2]}選舉區"

    def add_stations(self, kind: str, names: dict, prof: tuple, votes: tuple) -> None:
        year = self.year.year
        path, rows = prof
        for line, r in rows:
            if not is_station(r):
                continue
            contest, station = contest_id(year, kind, r), station_id(year, r)
            valid, invalid, cast, eligible = map(int, r[6:10])
            town = r[0] + r[1] + r[3]
            self.t["station_turnout"].append(
                {
                    "station_id": station,
                    "contest_id": contest,
                    "town_code": town,
                    "eligible": eligible,
                    "ballots_cast": cast,
                    "valid": valid,
                    "invalid": invalid,
                    **self.src(path, line),
                }
            )
            codes, method = expand_villages(r, names[(r[0], r[1], r[3], r[4])], self.towns[town])
            self.t["station_villages"] += [
                {
                    "station_id": station,
                    "contest_id": contest,
                    "village_version_id": f"{code}@{self.year.date}",
                    "method": method,
                }
                for code in codes
            ]
        path, rows = votes
        for line, r in rows:
            if is_station(r):
                contest = contest_id(year, kind, r)
                self.t["station_results"].append(
                    {
                        "station_id": station_id(year, r),
                        "contest_id": contest,
                        "candidate_id": f"{contest}-{int(r[6]):02d}",
                        "votes": int(r[7]),
                        **self.src(path, line),
                    }
                )

    def parse(self) -> dict[str, pl.DataFrame]:
        year, source = self.year, self.year.source
        self.contests: dict[str, dict] = {}

        # 先登記所有種類的行政區，合併投票所才找得到成員村里
        base = {}
        for folders in year.folders.values():
            for f in folders:
                base[f] = self.read_base(source / f.removeprefix("old/"))
        with SUPPLEMENT.open(encoding="utf-8", newline="") as f:
            for line, r in enumerate(csv.DictReader(f), 2):
                if r["election"] == str(year.year):
                    src = {"src_file": SUPPLEMENT.name, "src_line": line}
                    self.add_village(r["code"], r["name"], src)

        recode = recode_2016(source) if year.year == 2016 else {}
        for kind, folders in year.folders.items():
            self.t["elections"].append(
                {
                    "election_id": f"{year.year}-{kind}",
                    "date": year.date,
                    "type": kind,
                    "name": KINDS[kind][0],
                    "source_id": SOURCE_ID,
                }
            )
            for f in folders:
                folder = source / f
                for _, r in read_rows(table(folder, "elpaty")):
                    if self.parties.setdefault(int(r[0]), r[1]) != r[1]:
                        raise ValueError(f"{year.year} 政黨代號重複：{r}")
                names = {(k[0], k[1], k[3], k[4]): v for k, v in base[f].items()}
                path = table(folder, "elcand")
                self.add_contests(kind, base[f], path, read_rows(path))
                tables = []
                for name in ("elprof", "elctks"):
                    path = table(folder, name)
                    rows = [(line, r) for line, r in read_rows(path) if is_station(r)]
                    if f.startswith("old/"):
                        rows = [(n, recode[(r[0], r[1], r[5])] + r[5:]) for n, r in rows]
                    tables.append((path, rows))
                if f.startswith("old/"):
                    president = read_rows(table(source / "總統", "elbase"))
                    names = {
                        (r[0], r[1], r[3], r[4]): fix_name(r[5], self.pua) for _, r in president
                    }
                self.add_stations(kind, names, *tables)
                if kind == "ly_party":
                    self.add_list(folder)
        if year.year == 2022:
            self.add_rerun()

        t = self.t
        t["contests"] = list(self.contests.values())
        used = {c["party_id"] for c in t["candidates"]}
        t["parties"] = [
            {"party_id": k, "name": v} for k, v in sorted(self.parties.items()) if k in used
        ]
        t["villages"] = [self.villages[k] for k in sorted(self.villages)]
        t["areas"] = [{"code": k, **v} for k, v in sorted(self.areas.items())]
        frames = {k: pl.DataFrame(v, infer_schema_length=None) for k, v in t.items()}
        frames["stations"] = self.stations(frames)
        frames["unknown_chars"] = pl.DataFrame(
            self.unknown,
            schema=dict.fromkeys(("codepoint", "text", "src_file"), pl.String)
            | {"src_line": pl.Int64},
        )
        return frames

    def add_list(self, folder: Path) -> None:
        path = table(folder, "elrepm")
        for line, r in read_rows(path):
            src = self.src(path, line)
            self.t["list_candidates"].append(
                {
                    "contest_id": f"{self.year.year}-ly_party",
                    "party_id": int(r[0]),
                    "rank": int(r[1]),
                    "name": self.person(r[2], src),
                    "elected": r[9] in ELECTED,
                    **src,
                }
            )

    def add_rerun(self) -> None:
        cands, prof, votes = rerun_rows(self.towns)
        election = "2022-mayor_rerun"
        self.t["elections"].append(
            {
                "election_id": election,
                "date": RERUN_DATE,
                "type": "mayor",
                "name": "嘉義市長重行選舉",
                "source_id": SOURCE_ID,
            }
        )
        self.add_contests("mayor", {}, RERUN / "cand.csv", cands)
        self.contests["2022-mayor-10020"]["election_id"] = election
        names = {(c[:2], c[2:5], c[5:8], "0" + c[8:]): v["name"] for c, v in self.villages.items()}
        path = RERUN / "prof.csv"
        self.add_stations("mayor", names, (path, prof), (path, votes))

    def stations(self, frames: dict[str, pl.DataFrame]) -> pl.DataFrame:
        """投票所名稱與地址只有 2014、2024 年有；其他年份留空。"""
        ids = sorted(set(frames["station_turnout"]["station_id"]))
        path = ADDRESSES.get(self.year.year)
        found = {}
        if path:
            county = {v["name"]: k for k, v in self.areas.items() if v["level"] == "county"}
            for line, r in read_rows(path)[1:]:
                if self.year.year == 2014:  # 「臺北市北投區第0001投開票所」；桃園縣當年 12 月升格
                    place, box = re.fullmatch(r"(.{3}).+?第(\d+)投開?票所", r[0]).groups()
                    place = place.replace("桃園縣", "桃園市")
                    r = [place, box, *r[1:]]
                key = f"{self.year.year}-{county[r[0].replace('台', '臺')]}-{r[1].zfill(4)}"
                if key in found:
                    raise ValueError(f"投票所地址重複：{r}")
                src = {"src_file": path.name, "src_line": line}
                found[key] = {
                    "name": self.person(r[2], src),
                    "address": self.person(r[3], src),
                    **src,
                }
            if found.keys() != set(ids):
                raise ValueError(
                    f"地址檔與得票檔的投票所不同：{sorted(found.keys() ^ set(ids))[:5]}"
                )
        empty = {"name": None, "address": None, "src_file": None, "src_line": None}
        return pl.DataFrame(
            [{"station_id": s, **found.get(s, empty)} for s in ids],
            schema={
                "station_id": pl.String,
                "name": pl.String,
                "address": pl.String,
                "src_file": pl.String,
                "src_line": pl.Int64,
            },
        )


def run(year: int) -> str:
    out = YEARS[year].interim
    frames = Parser(YEARS[year]).parse()
    out.mkdir(parents=True, exist_ok=True)
    for old in out.glob("*.parquet"):
        old.unlink()
    for name, frame in frames.items():
        frame.write_parquet(out / f"{name}.parquet")
    return f"{year}：" + "、".join(f"{k} {v.height:,}" for k, v in frames.items())


def main() -> None:
    years = [int(a) for a in sys.argv[1:]] or list(YEARS)
    with ProcessPoolExecutor(max_workers=3) as pool:
        for line in pool.map(run, years):
            print(line, flush=True)


if __name__ == "__main__":
    main()
