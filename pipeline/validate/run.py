"""驗證各年份的解析結果。任何一項失敗就以非零狀態結束，不得發布。"""

import json
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import polars as pl

from pipeline.elections import COARSE_2010, COUNTIES_2009, KINDS, SEATS, YEARS, Year
from pipeline.fetch.profile import profile
from pipeline.parse.cec import (
    AREA_COUNTS,
    ELECTED,
    PRIVATE_USE,
    RERUN,
    UNKNOWN_CHAR,
    contest_id,
    is_station,
    load_pua,
    read_rows,
    table,
)
from pipeline.parse.y2026 import FROM_OWNER, KINDS_2026, files, flat, owner_files
from pipeline.validate import checks

OFFICIAL = Path("data/raw/official")
TURNOUT = {
    "valid": "valid_ticket",
    "invalid": "invalid_ticket",
    "ballots_cast": "vote_ticket",
    "eligible": "votable_population",
}
SUBTOTALS = (
    "station_without_votes",
    "candidate_sum_ne_valid",
    "rollup_votes",
    "rollup_valid",
    "rollup_eligible",
)
# 官方檔案的彙總列本身有錯（data/known_issues.yaml）；投票所列與官網一致，只容許這幾筆
KNOWN_SUBTOTALS = {
    (f"{COUNTIES_2009}/區域議員", "candidate_sum_ne_valid"): 2,
    (f"{COUNTIES_2009}/區域議員", "rollup_valid"): 2,
    (f"{COUNTIES_2009}/區域議員", "rollup_eligible"): 2,
}
# 村里長與代表的候選人檔，與官網差多少（候選人數, 當選人數, 得票）
KNOWN_COARSE = {
    ("village_chief", "01004"): (0, 0, -300),
    ("village_chief", "01008"): (-1, 0, 378),
    ("village_chief", "01009"): (-5, 0, 0),
    ("village_chief", "01011"): (0, -1, 0),
    ("village_chief", "02001"): (-1, 0, 0),
    ("rep", "01004"): (0, 0, 180),
    ("rep", "01007"): (0, 0, 100),
    ("rep", "01008"): (0, 0, 732),
    ("rep", "01009"): (-1, 0, 0),
}
Tables = dict[str, pl.DataFrame]


def detail_level(kind: str) -> str:
    """官網能逐選舉區核對的層級：C 縣市、A 選舉區、D 鄉鎮市區、L 村里。"""
    return {"nation": "C", "county": "C", "town": "D", "village": "L"}.get(KINDS[kind][1], "A")


def official(year: int, kind: str, file: str, level: str) -> list[dict]:
    paths = sorted((OFFICIAL / str(year)).glob(f"{kind}-{file}-{level}*.json"))
    if not paths:
        raise FileNotFoundError(f"缺少官方核對檔：{year} {kind}-{file}-{level}")
    return [
        household_codes(year, row)
        for p in paths
        for rows in json.loads(p.read_text("utf-8")).values()
        for row in rows
    ]


def official_contest(year: int, kind: str, r: dict) -> str:
    return contest_id(year, kind, [r[f"{k}_code"] for k in ("prv", "city", "area", "dept", "li")])


def household_codes(year: int, r: dict) -> dict:
    """舊制年份改用官網附的戶政代碼；全國列沒有，維持原樣。"""
    if YEARS[year].legacy and r.get("ris_prv_code"):
        prv, city, dept = (r[f"ris_{k}_code"] for k in ("prv", "city", "dept"))
        dept = dept.replace("A", "0")  # 後來改制為縣轄市的鄉鎮，官網尾碼是 A
        if prv + city == "10003":  # 桃園縣升格前的代碼
            prv, city = "68", "000"
        r |= {"prv_code": prv, "city_code": city, "dept_code": dept}
    return r


def of_kind(frame: pl.DataFrame, year: int, kind: str) -> pl.DataFrame:
    return frame.filter(pl.col("contest_id").str.split("-").list.get(1) == kind)


def check_official_votes(year: Year, t: Tables) -> list[str]:
    """每位候選人在各縣市的得票；全國選舉另外比對全國總數。"""
    results = t["station_results"].with_columns(county=pl.col("station_id").str.slice(5, 5))
    problems = []
    for kind in year.official:
        mine = of_kind(results, year.year, kind)
        rows = {
            (
                r["prv_code"] + r["city_code"],
                f"{official_contest(year.year, kind, r)}-{r['cand_no']:02d}",
                r["ticket_num"],
            )
            for r in official(year.year, kind, "tickets", detail_level(kind))
        }
        want = pl.DataFrame(list(rows), ["county", "candidate_id", "votes"], orient="row")
        got = mine.group_by("county", "candidate_id").agg(pl.col("votes").sum())
        problems += checks.matches_official(got, want, ["county", "candidate_id"])
        if KINDS[kind][1] == "nation":
            rows = {
                (f"{year.year}-{kind}-{r['cand_no']:02d}", r["ticket_num"])
                for r in official(year.year, kind, "tickets", "N")
            }
            want = pl.DataFrame(list(rows), ["candidate_id", "votes"], orient="row")
            got = mine.group_by("candidate_id").agg(pl.col("votes").sum())
            problems += checks.matches_official(got, want, ["candidate_id"])
    return problems


def check_official_turnout(year: Year, t: Tables) -> list[str]:
    turnout = t["station_turnout"].with_columns(county=pl.col("station_id").str.slice(5, 5))
    problems = []
    for kind in year.official:
        mine = of_kind(turnout, year.year, kind)
        national = KINDS[kind][1] == "nation" or kind == "ly_district"
        for level in ("N", "C") if national else dict.fromkeys(("C", detail_level(kind))):
            rows = official(year.year, kind, "profiles", level)
            if level == "N":
                got, area = mine.with_columns(area=pl.lit("00000")), None
            elif level == "C":
                got, area = mine.rename({"county": "area"}), None
            else:
                got, area = mine.rename({"contest_id": "area"}), official_contest
            want = pl.DataFrame(
                [
                    {
                        "area": area(year.year, kind, r)
                        if area
                        else r["prv_code"] + r["city_code"],
                        **{k: r[v] for k, v in TURNOUT.items()},
                    }
                    for r in rows
                ]
            )
            got = got.group_by("area").agg(pl.col(checks.TURNOUT).sum())
            problems += [f"{kind} {p}" for p in checks.matches_official(got, want, ["area"])]
    return problems


def check_file_subtotals(year: Year) -> list[str]:
    """檔案自帶的村里、鄉鎮、選舉區、縣市、全國彙總列。不算獨立來源，但能抓到漏讀。"""
    problems = []
    for folders in year.folders.values():
        for f in folders:
            found = profile(year.source / f)
            problems += [
                f"{f} {k}={found[k]}"
                for k in SUBTOTALS
                if found[k] != KNOWN_SUBTOTALS.get((f, k), 0)
            ]
    return problems


def check_winners(year: Year, t: Tables) -> list[str]:
    """當選人與網站名單一致，且每區當選人數等於應選名額。同票待抽籤的另計。"""
    problems = []
    cands = t["candidates"]
    pua = load_pua(year.year)
    seats = dict(t["contests"].select("contest_id", "seats").iter_rows())
    for kind in year.official:
        if kind == "ly_party":
            continue
        level = "N" if KINDS[kind][1] == "nation" else detail_level(kind)
        rows = official(year.year, kind, "tickets", level)
        want = {
            (
                f"{official_contest(year.year, kind, r)}-{r['cand_no']:02d}",
                PRIVATE_USE.sub(UNKNOWN_CHAR, r["cand_name"].strip().translate(pua)),
            )
            for r in rows
            if r["is_victor"] in ELECTED
        }
        mine = of_kind(cands, year.year, kind).filter("elected")
        got = {(c.removesuffix("v"), n) for c, n in mine.select("candidate_id", "name").iter_rows()}
        if {c for c, _ in got} != {c for c, _ in want}:
            problems.append(f"{kind} 當選人不符：{sorted(got ^ want)[:6]}")
        elif got != want:
            print(f"    {year.year} {kind} 當選人姓名寫法不同：{sorted(got ^ want)}")
        if kind not in SEATS:
            # 議員與代表的應選名額不在得票檔，用官網的當選人數核對
            for r in official(year.year, kind, "profiles", level):
                seats[official_contest(year.year, kind, r)] = r["elected_num"]

    elected = cands.filter("elected", ~pl.col("is_deputy"))
    won = dict(elected.group_by("contest_id").len().iter_rows())
    if "list_candidates" in t:
        listed = t["list_candidates"].filter("elected")
        won |= dict(listed.group_by("contest_id").len().iter_rows())
    if "ly_party" in year.official:
        listed = dict(t["list_candidates"].filter("elected").group_by("party_id").len().iter_rows())
        rows = official(year.year, "ly_party", "tickets", "N")
        if listed != {r["party_code"]: r["elected_num"] for r in rows if r["elected_num"]}:
            problems.append("不分區各黨當選人數不符")

    undecided = cands.filter(
        pl.col("elected").is_null(), ~pl.col("contest_id").str.contains("party")
    )
    tied = set(undecided["contest_id"])
    for contest in seats:
        if contest not in tied and seats[contest] != won.get(contest, 0):
            problems.append(f"{contest} 當選 {won.get(contest, 0)} 人，應選 {seats[contest]}")
    return problems + check_ties(t, undecided, seats, won)


def check_ties(t: Tables, undecided: pl.DataFrame, seats: dict, won: dict) -> list[str]:
    """「?」必須是得票相同，而且剩下的名額不夠分。"""
    votes = dict(
        t["station_results"].group_by("candidate_id").agg(pl.col("votes").sum()).iter_rows()
    )
    problems = []
    for (contest,), group in undecided.group_by("contest_id"):
        same = {votes[c] for c in group["candidate_id"]}
        left = seats[contest] - won.get(contest, 0)
        if len(same) != 1 or not 0 <= left < group.height:
            problems.append(f"{contest} 的「?」不是同票：{same}，剩 {left} 席")
    return problems


def check_row_counts(year: Year, t: Tables) -> list[str]:
    """每一個投票所列都要出現在輸出中。"""
    problems = []
    for kind, folders in year.folders.items():
        for name, output in (("elprof", "station_turnout"), ("elctks", "station_results")):
            raw = sum(
                is_station(r) for f in folders for _, r in read_rows(table(year.source / f, name))
            )
            files = ~pl.col("src_file").str.starts_with(RERUN.name)
            got = of_kind(t[output], year.year, kind).filter(files).height
            if raw != got:
                problems.append(f"{kind}/{name}：原始 {raw} 列，輸出 {got} 列")
    return problems


def check_owner_files(t: Tables) -> dict[str, list[str]]:
    """2026 年：列數、整理檔自帶的合計，以及整理檔和官網逐投票所、逐候選人的比對。"""
    turnout, results = t["station_turnout"], t["station_results"]
    lost, totals = [], []
    raw = {}
    for kind, group in owner_files().items():
        raw[kind] = (
            sum(len(f.stations["st"]) for f in group),
            sum(len(f.stations["st"]) * len(f.cands) for f in group),
        )
        for f in group:
            by_town: dict[str, list[int]] = {}
            for _, town, _, _, counts, votes in f.rows():
                row = [*votes, *counts]
                have = by_town.setdefault(town, [0] * len(row))
                by_town[town] = [a + b for a, b in zip(have, row, strict=True)]
            by_town["合計"] = [sum(c) for c in zip(*by_town.values(), strict=True)]
            for name, want in ({x["town"]: x for x in f.towns} | {"合計": f.total}).items():
                row = [*want["votes"], *(want[k] for k in ("valid", "invalid", "cast", "electors"))]
                if by_town.pop(name, None) != row:
                    totals.append(f"{f.path} {name} 的合計與投票所加總不同")
            totals += [f"{f.path} 沒有 {name} 的合計" for name in by_town]
    different = []
    for kind in KINDS_2026:
        profiles = [r for p in files(kind, "profiles", "T") for r in flat(p)]
        tickets = [r for p in files(kind, "tickets", "T") for r in flat(p)]
        mine = of_kind(turnout, 2026, kind), of_kind(results, 2026, kind)
        want = raw.get(kind, (len(profiles), len(tickets)))
        if (got := tuple(m.height for m in mine)) != want:
            lost.append(f"{kind}：原始 {want} 列，輸出 {got} 列")

        def station(r: dict) -> str:
            return f"2026-{r['prv_code']}{r['city_code']}-{r['tbox_no']}"

        if kind not in FROM_OWNER:
            continue  # 票數本來就取自官網，另由各層合計核對
        want = pl.DataFrame(
            [
                {
                    "station_id": station(r),
                    "contest_id": official_contest(2026, kind, r),
                    **{k: r[v] for k, v in TURNOUT.items()},
                }
                for r in profiles
            ]
        )
        keys = ["station_id", "contest_id"]
        different += checks.matches_official(mine[0].select(*want.columns), want, keys)
        want = pl.DataFrame(
            [
                {
                    "station_id": station(r),
                    "candidate_id": f"{official_contest(2026, kind, r)}-{r['cand_no']:02d}",
                    "votes": r["ticket_num"],
                }
                for r in tickets
            ]
        )
        keys = ["station_id", "candidate_id"]
        different += checks.matches_official(mine[1].select(*want.columns), want, keys)
    return {
        "原始列無遺漏": lost,
        "整理檔的鄉鎮與選舉區合計一致": totals,
        "整理檔與官網每個投票所一致": different,
    }


def check_coarse(t: Tables) -> list[str]:
    """只到村里或鄉鎮的選舉：與官網逐縣市比對票數、投票數、選舉人數、候選人數與當選人數。"""
    problems = []
    for kind, *_ in COARSE_2010:
        rows = json.loads((OFFICIAL / f"2010/{kind}-area-profiles.json").read_text("utf-8"))
        want = {
            r["prv_code"] + r["city_code"]: (
                *(r[TURNOUT[k]] for k in AREA_COUNTS),
                *(r["cand_num"], r["elected_num"], r["valid_ticket"]),
            )
            for group in rows.values()
            for r in group
        }
        county = pl.col("province") + pl.col("city")
        turnout = t["area_turnout"].filter(
            pl.col("kind") == kind,
            *(pl.col(k).str.strip_chars("0") == "" for k in ("area", "town", "village")),
            county != "00000",
        )
        cands = (
            t["area_candidates"]
            .filter(pl.col("kind") == kind)
            .group_by(county.alias("county"))
            .agg(pl.len(), pl.col("elected").sum(), pl.col("votes").sum())
        )
        found = {c: tuple(rest) for c, *rest in cands.iter_rows()}
        got = {
            c: (
                *counts,
                *(
                    n - known
                    for n, known in zip(
                        found[c], KNOWN_COARSE.get((kind, c), (0, 0, 0)), strict=True
                    )
                ),
            )
            for c, *counts in turnout.select(county, *AREA_COUNTS).iter_rows()
        }
        problems += [
            f"{kind} {c}：檔案 {got.get(c)}，官網 {want.get(c)}"
            for c in sorted(got.keys() | want.keys())
            if got.get(c) != want.get(c)
        ]
    return problems


def load(year: Year) -> Tables:
    return {p.stem: pl.read_parquet(p) for p in year.interim.glob("*.parquet")}


def validate(number: int) -> dict[str, list[str]]:
    year = YEARS[number]
    t = load(year)
    votes, turnout = t["station_results"], t["station_turnout"]
    station_contest = ["station_id", "contest_id"]
    return {
        "候選人票數總和＝有效票": checks.candidate_sum(votes, turnout),
        "有效票＋無效票＝投票數≤選舉人數": checks.turnout_identity(turnout),
        "主鍵不重複": checks.unique_keys(turnout, station_contest)
        + checks.unique_keys(votes, ["station_id", "candidate_id"])
        + checks.unique_keys(t["candidates"], ["candidate_id"])
        + checks.unique_keys(t["villages"], ["village_version_id"]),
        "關聯完整": checks.references(votes, t["candidates"], "candidate_id")
        + checks.references(turnout, t["contests"], "contest_id")
        + checks.references(turnout, t["stations"], "station_id")
        + checks.references(turnout, t["station_villages"], "station_id")
        + checks.references(t["station_villages"], t["villages"], "village_version_id")
        + checks.references(t["candidates"], t["parties"], "party_id"),
        **(
            check_owner_files(t)
            if year.by_station
            else {
                "原始列無遺漏": check_row_counts(year, t),
                "檔案內彙總列一致": check_file_subtotals(year),
            }
        ),
        "官網得票一致": check_official_votes(year, t),
        "官網投票數與選舉人數一致": check_official_turnout(year, t),
        "當選人與應選名額一致": check_winners(year, t),
    } | ({"村里長與代表的縣市合計和官網一致": check_coarse(t)} if number == 2010 else {})


def main(years: list[int] | None = None) -> int:
    years = years or [int(a) for a in sys.argv[1:]] or list(YEARS)
    failed = False
    with ProcessPoolExecutor(max_workers=3) as pool:
        for year, results in zip(years, pool.map(validate, years), strict=True):
            unchecked = [KINDS[k][0] for k in YEARS[year].folders if k not in YEARS[year].official]
            print(year, f"（官網沒有{'、'.join(unchecked)}，只做檔案內檢查）" if unchecked else "")
            for name, problems in results.items():
                print("  通過" if not problems else f"  失敗 {len(problems)}", name, flush=True)
                for p in problems[:12]:
                    print("      ", p)
                failed |= bool(problems)
    return int(failed)


if __name__ == "__main__":
    sys.exit(main())
