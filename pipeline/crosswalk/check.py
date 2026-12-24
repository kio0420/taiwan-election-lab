"""獨立檢查對應表：只讀輸出的 CSV 與原始計票表，不使用建表程式的中間結果。"""

import csv
import sys
from collections import defaultdict
from pathlib import Path

import polars as pl

from pipeline.elections import BASE, KINDS, LATER, PAST, YEARS

OUT = Path("data/published/crosswalk")
METHODS = {
    *("exact", "code_name", "rename", "merge", "split_pop"),
    *("split_electors", "split_area", "manual"),
}


def read(name: str) -> list[dict[str, str]]:
    with (OUT / name).open(encoding="utf-8") as f:
        return list(csv.DictReader(f))


def weights_of(rows: list[dict[str, str]]) -> dict[str, dict[str, float]]:
    out: dict[str, dict[str, float]] = defaultdict(dict)
    for r in rows:
        if r["to_id"] in out[r["from_id"]]:
            raise ValueError(f"{r['from_name']} → {r['to_name']} 重複")
        out[r["from_id"]][r["to_id"]] = float(r["weight"])
    return out


def structure(
    label: str, rows: list[dict[str, str]], olds: set[str], news: set[str], waiting: set[str]
) -> list[str]:
    """欄位值、權重合計、每個舊村里都有交代、每個新村里都有來源或可解釋。"""
    errors = []
    weights = weights_of(rows)
    for r in rows:
        if r["method"] not in METHODS or r["confidence"] not in {"high", "medium", "low"}:
            errors.append(f"{label} {r['from_name']}：method 或 confidence 不合規定")
        if not r["source"].strip():
            errors.append(f"{label} {r['from_name']}：沒有來源")
        if r["confidence"] == "high" and int(r["from_year"]) <= 2016:
            errors.append(f"{label} {r['from_name']}：2016 年以前信心不可為 high")
    for old, parts in weights.items():
        if abs(sum(parts.values()) - 1) > 1e-9 or min(parts.values()) <= 0:
            errors.append(f"{label} {old}：權重 {parts}")
    if stray := weights.keys() - olds:
        errors.append(f"{label}：不存在的舊村里 {sorted(stray)[:5]}")
    if stray := {n for p in weights.values() for n in p} - news:
        errors.append(f"{label}：不存在的新村里 {sorted(stray)[:5]}")
    if both := weights.keys() & waiting:
        errors.append(f"{label}：同時有對應又在待審 {sorted(both)[:5]}")
    if lost := olds - weights.keys() - waiting:
        errors.append(f"{label}：沒有對應也不在待審 {sorted(lost)[:5]}")
    return errors


def village_votes(year: int, kind: str) -> tuple[dict[str, dict[int, int]], int, int]:
    """（村里: {號次: 票}）、多村里合併投票所的票、全部的票。"""
    root = YEARS[year].interim
    prefix = f"{year}-{kind}-" if KINDS[kind][1] != "nation" else f"{year}-{kind}"
    match = pl.col("contest_id").str.starts_with(prefix)
    results = pl.read_parquet(root / "station_results.parquet").filter(match)
    links = pl.read_parquet(root / "station_villages.parquet").filter(match)
    single = links.filter(pl.col("method") == "single")
    joined = results.join(single, on=["station_id", "contest_id"], how="left")
    shared = joined.filter(pl.col("village_version_id").is_null())["votes"].sum()
    out: dict[str, dict[int, int]] = defaultdict(dict)
    groups = joined.drop_nulls("village_version_id").group_by(
        "village_version_id", "contest_id", "candidate_id"
    )
    for village, contest, candidate, votes in groups.agg(pl.col("votes").sum()).iter_rows():
        out[village][(contest, candidate)] = votes
    return out, shared, results["votes"].sum()


def conservation(label: str, year: int, weights: dict[str, dict[str, float]]) -> list[str]:
    """逐選舉種類、逐候選人：換算後＋待審＋合併投票所＝原始總票數。"""
    errors = []
    for kind in YEARS[year].folders:
        votes, shared, total = village_votes(year, kind)
        before: dict = defaultdict(int)
        after: dict = defaultdict(float)
        held = 0
        for village, tally in votes.items():
            parts = weights.get(village)
            if parts is None:
                held += sum(tally.values())
                continue
            for key, n in tally.items():
                before[key] += n
                for weight in parts.values():
                    after[key] += n * weight
        worst = max((abs(after[k] - n) for k, n in before.items()), default=0.0)
        gap = sum(after.values()) + held + shared - total
        if worst > 1e-6 or abs(gap) > 1e-3 or not total:
            errors.append(f"{label} {KINDS[kind][0]}：候選人最大差 {worst}，總票差 {gap}")
    return errors


def main() -> int:
    ids = {
        y: set(pl.read_parquet(YEARS[y].interim / "villages.parquet")["village_version_id"])
        for y in YEARS
    }
    errors = []
    pairs, latest, review = read("crosswalk.csv"), read("crosswalk_latest.csv"), read("review.csv")
    years = list(PAST)
    for a, b in zip(years, years[1:], strict=False):
        rows = [r for r in pairs if r["from_year"] == str(a)]
        waiting = {r["from_id"] for r in review if r["from_year"] == str(a)}
        errors += structure(f"{a}→{b}", rows, ids[a], ids[b], waiting)
        errors += conservation(f"{a}→{b}", a, weights_of(rows))
    waiting_all = {r["from_id"] for r in review}
    for a in years[:-1]:
        rows = [r for r in latest if r["from_year"] == str(a)]
        found = {r["from_id"] for r in rows}
        # 不能換算到最新一年的，必須是自己待審，或途中經過待審的村里
        lost = ids[a] - found
        errors += structure(f"{a}→{years[-1]}", rows, ids[a], ids[years[-1]], lost)
        errors += conservation(f"{a}→{years[-1]}", a, weights_of(rows))
        reach = {v: {v} for v in ids[a]}
        for y in years[years.index(a) : -1]:
            step = weights_of([r for r in pairs if r["from_year"] == str(y)])
            blocked = {s for s, at in reach.items() if at & waiting_all}
            reach = {
                s: at if s in blocked else {n for v in at for n in step[v]}
                for s, at in reach.items()
            }
        if lost != {s for s, at in reach.items() if at & waiting_all}:
            errors.append(f"{a}→{years[-1]}：無法換算的村里與待審清單不一致")
    for a in LATER:
        rows = [r for r in pairs if r["from_year"] == str(a)]
        waiting = {r["from_id"] for r in review if r["from_year"] == str(a)}
        errors += structure(f"{a}→{BASE}", rows, ids[a], ids[BASE], waiting)
        errors += conservation(f"{a}→{BASE}", a, weights_of(rows))
        if rows != [r for r in latest if r["from_year"] == str(a)]:
            errors.append(f"{a}→{BASE}：兩個對應表不同")
    for e in errors:
        print("✗", e)
    if not errors:
        print("對應表檢查全部通過：權重合計、村里齊全、逐候選人票數守恆")
    return bool(errors)


if __name__ == "__main__":
    sys.exit(main())
