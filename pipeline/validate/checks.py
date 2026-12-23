"""SPEC 第 8 節的驗證。每個函式回傳問題清單，空清單代表通過。"""

import polars as pl

TURNOUT = ["valid", "invalid", "ballots_cast", "eligible"]


def _report(frame: pl.DataFrame, label: str) -> list[str]:
    return [f"{label}：{row}" for row in frame.iter_rows(named=True)]


def candidate_sum(results: pl.DataFrame, turnout: pl.DataFrame) -> list[str]:
    """候選人票數總和＝有效票數，且兩張表的投票所完全相同。"""
    keys = ["station_id", "contest_id"]
    bad = (
        results.group_by(keys)
        .agg(pl.col("votes").sum())
        .join(turnout.select(*keys, "valid"), on=keys, how="full", coalesce=True)
        .filter(pl.col("votes").ne_missing(pl.col("valid")))
    )
    return _report(bad, "候選人票數總和≠有效票")


def turnout_identity(turnout: pl.DataFrame) -> list[str]:
    bad = turnout.filter(pl.col("valid") + pl.col("invalid") != pl.col("ballots_cast"))
    over = turnout.filter(pl.col("ballots_cast") > pl.col("eligible"))
    return _report(bad, "有效票＋無效票≠投票數") + _report(over, "投票數大於選舉人數")


def unique_keys(frame: pl.DataFrame, keys: list[str]) -> list[str]:
    return _report(frame.group_by(keys).len().filter(pl.col("len") > 1), "主鍵重複")


def references(child: pl.DataFrame, parent: pl.DataFrame, key: str) -> list[str]:
    bad = child.select(key).unique().join(parent, on=key, how="anti")
    return _report(bad, f"{key} 找不到對應")


def matches_official(ours: pl.DataFrame, official: pl.DataFrame, keys: list[str]) -> list[str]:
    """逐格比對；任何一邊多出來的列也算錯。"""
    values = [c for c in official.columns if c not in keys]
    both = ours.join(official, on=keys, how="full", coalesce=True, suffix="_official")
    bad = both.filter(
        pl.any_horizontal(pl.col(v).ne_missing(pl.col(f"{v}_official")) for v in values)
    )
    return _report(bad, "與官方數字不符")
