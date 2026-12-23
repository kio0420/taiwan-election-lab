"""驗證 2024 解析結果。任何一項失敗就以非零狀態結束，不得發布。"""

import json
import sys
from pathlib import Path

import polars as pl

from pipeline.parse.cec_2024 import ELECTIONS, OUT, SOURCE, YEAR, contest_id, is_station, read_rows
from pipeline.validate import checks

OFFICIAL = Path("data/raw/official/2024")
KINDS = [kind for kind, _, _ in ELECTIONS.values()]


def official(kind: str, table: str, level: str) -> list[dict]:
    """level：N 全國、C 縣市、A 選舉區（只有區域立委，各縣市一檔）。"""
    paths = sorted(OFFICIAL.glob(f"{kind}-{table}-{level}*.json"))
    if not paths:
        raise FileNotFoundError(f"缺少官方核對檔：{kind}-{table}-{level}")
    return [
        row for p in paths for rows in json.loads(p.read_text("utf-8")).values() for row in rows
    ]


def official_contest(kind: str, r: dict) -> str:
    return contest_id(kind, [r["prv_code"], r["city_code"], r["area_code"]])


def check_official_votes(t: dict[str, pl.DataFrame]) -> list[str]:
    """全國與縣市的每位候選人得票。區域立委改比對各選舉區。"""
    results = t["station_results"].with_columns(county=pl.col("station_id").str.slice(5, 5))
    problems = []
    for kind in KINDS:
        mine = results.filter(pl.col("contest_id").str.starts_with(f"{YEAR}-{kind}"))
        rows = {
            (
                r["prv_code"] + r["city_code"],
                f"{official_contest(kind, r)}-{r['cand_no']:02d}",
                r["ticket_num"],
            )
            for r in official(kind, "tickets", "A" if kind == "ly_district" else "C")
        }
        want = pl.DataFrame(list(rows), ["county", "candidate_id", "votes"], orient="row")
        got = mine.group_by("county", "candidate_id").agg(pl.col("votes").sum())
        problems += checks.matches_official(got, want, ["county", "candidate_id"])
        if kind != "ly_district":
            rows = {
                (f"{YEAR}-{kind}-{r['cand_no']:02d}", r["ticket_num"])
                for r in official(kind, "tickets", "N")
            }
            want = pl.DataFrame(list(rows), ["candidate_id", "votes"], orient="row")
            got = mine.group_by("candidate_id").agg(pl.col("votes").sum())
            problems += checks.matches_official(got, want, ["candidate_id"])
    return problems


def check_official_turnout(t: dict[str, pl.DataFrame]) -> list[str]:
    names = {
        "valid": "valid_ticket",
        "invalid": "invalid_ticket",
        "ballots_cast": "vote_ticket",
        "eligible": "votable_population",
    }
    turnout = t["station_turnout"].with_columns(area=pl.col("station_id").str.slice(5, 5))
    problems = []
    for kind in KINDS:
        mine = turnout.filter(pl.col("contest_id").str.starts_with(f"{YEAR}-{kind}"))
        for level in ("N", "C"):
            frame = mine if level == "C" else mine.with_columns(area=pl.lit("00000"))
            got = frame.group_by("area").agg(pl.col(checks.TURNOUT).sum())
            want = pl.DataFrame(
                [
                    {"area": r["prv_code"] + r["city_code"], **{k: r[v] for k, v in names.items()}}
                    for r in official(kind, "profiles", level)
                ]
            )
            problems += [f"{kind} {p}" for p in checks.matches_official(got, want, ["area"])]
    return problems


def check_file_subtotals() -> list[str]:
    """檔案自帶的村里、鄉鎮、選舉區、縣市、全國彙總列。不算獨立來源，但能抓到漏讀。"""
    from pipeline.fetch.profile import profile

    fields = (
        "station_without_votes",
        "candidate_sum_ne_valid",
        "rollup_votes",
        "rollup_valid",
        "rollup_eligible",
    )
    problems = []
    for folder in ELECTIONS:
        found = profile(SOURCE / folder)
        problems += [f"{folder} {f}={found[f]}" for f in fields if found[f]]
    return problems


def check_winners(t: dict[str, pl.DataFrame]) -> list[str]:
    """當選人與網站名單一致，且每區當選人數等於應選名額。"""
    problems = []
    cands = t["candidates"].filter(pl.col("elected").is_not_null())
    for kind in KINDS:
        if kind == "ly_party":
            continue
        want = {
            (f"{official_contest(kind, r)}-{r['cand_no']:02d}", r["cand_name"])
            for r in official(kind, "tickets", "A" if kind == "ly_district" else "N")
            if r["is_victor"] in ("*", "!")
        }
        mine = cands.filter(pl.col("contest_id").str.starts_with(f"{YEAR}-{kind}"), "elected")
        got = {(c.removesuffix("v"), n) for c, n in mine.select("candidate_id", "name").iter_rows()}
        if got != want:
            problems.append(f"{kind} 當選人不符：{sorted(got ^ want)}")
    listed = t["list_candidates"].filter("elected").group_by("party_id").len()
    want = {r["party_code"]: r["elected_num"] for r in official("ly_party", "tickets", "N")}
    if dict(listed.iter_rows()) != {k: v for k, v in want.items() if v}:
        problems.append("不分區各黨當選人數不符")

    seats = dict(t["contests"].select("contest_id", "seats").iter_rows())
    won = dict(
        pl.concat(
            [
                cands.filter("elected", ~pl.col("is_deputy")).select("contest_id"),
                t["list_candidates"].filter("elected").select("contest_id"),
            ]
        )
        .group_by("contest_id")
        .len()
        .iter_rows()
    )
    if seats != won:
        problems.append(f"當選人數≠應選名額：{set(seats.items()) ^ set(won.items())}")
    return problems


def check_row_counts(t: dict[str, pl.DataFrame]) -> list[str]:
    """每一個投票所列都要出現在輸出中。"""
    problems = []
    for folder, (kind, _, _) in ELECTIONS.items():
        for name, table in (("elprof", "station_turnout"), ("elctks", "station_results")):
            raw = sum(is_station(r) for _, r in read_rows(SOURCE / folder / f"{name}.csv"))
            got = t[table].filter(pl.col("contest_id").str.starts_with(f"{YEAR}-{kind}")).height
            if raw != got:
                problems.append(f"{folder}/{name}：原始 {raw} 列，輸出 {got} 列")
    return problems


def main() -> int:
    t = {p.stem: pl.read_parquet(p) for p in OUT.glob("*.parquet")}
    votes, turnout = t["station_results"], t["station_turnout"]
    station_contest = ["station_id", "contest_id"]
    results = {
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
        "原始列無遺漏": check_row_counts(t),
        "檔案內彙總列一致": check_file_subtotals(),
        "官網得票（全國、縣市、選舉區）一致": check_official_votes(t),
        "官網投票數與選舉人數一致": check_official_turnout(t),
        "當選人與應選名額一致": check_winners(t),
    }
    failed = False
    for name, problems in results.items():
        print("通過" if not problems else f"失敗 {len(problems)}", name)
        for p in problems[:5]:
            print("   ", p)
        failed |= bool(problems)
    return int(failed)


if __name__ == "__main__":
    sys.exit(main())
