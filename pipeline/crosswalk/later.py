"""基準年（2024）之後的選舉，把村里換算回基準年（D036）。

之後的村里調整沒有逐筆的公告清單，依據是官方界圖與舊界圖的重疊面積（data/published/boundary/merges.csv）。
"""

import csv
from pathlib import Path

from pipeline.crosswalk.model import Link, Review, Village, same_name

MERGES = Path("data/published/boundary/merges.csv")
EVIDENCE = "內政部村里界圖 2026-11-26 版與 2021 年版的重疊面積"


def rows() -> list[dict[str, str]]:
    with MERGES.open(encoding="utf-8") as f:
        return list(csv.DictReader(f))


def step(
    laters: dict[str, Village],
    base: dict[str, Village],
    changes: list[dict[str, str]],
    electors: tuple[dict[str, int], dict[str, int]],
) -> tuple[list[Link], list[Review]]:
    """laters 是之後的村里，base 是基準年的村里。回傳由之後對到基準年的結果。"""
    links, reviews, done = [], [], set()
    for r in changes:
        old = [base[c] for c in r["codes_2024"].split("、")]
        pieces = [laters[c] for c in r["codes_2026"].split("、")]
        done |= {v.code for v in pieces}
        note = f"{EVIDENCE}：{r['overlap']}"
        if len(old) == 1:
            links += [Link(p, old[0], 1.0, "merge", "medium", note) for p in pieces]
        else:
            reason = f"{'、'.join(v.name for v in old)}在 2024 年之後互相重組，界圖無法分開"
            reviews += [Review(p, reason, note, old) for p in pieces]
    rest = {c: v for c, v in laters.items() if c not in done}
    if lost := rest.keys() - base.keys():
        raise ValueError(f"2024 年沒有這些村里，界圖也沒有來源：{sorted(lost)}")
    for code, v in rest.items():
        links.append(
            same_name(
                v, base[code], "選舉人數", electors[0].get(v.id), electors[1].get(base[code].id)
            )
        )
    return links, reviews
