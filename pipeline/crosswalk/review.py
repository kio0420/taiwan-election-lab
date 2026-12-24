"""產生人工審查頁：單一 HTML 檔，不連網，直接用瀏覽器開啟。

審查結果匯出成 crosswalk_manual.csv，放到 data/ 後重跑 build 即生效。
"""

import csv
import json
from pathlib import Path

from pipeline.crosswalk.build import (
    MANUAL,
    OUT,
    Population,
    Village,
    build,
    load_changes,
    load_villages,
)
from pipeline.elections import YEARS
from pipeline.names import canonical

PAGE = Path(__file__).with_name("review.html")
COLUMNS = [
    *("from_year", "from_code", "from_name", "to_code", "to_name"),
    *("weight", "confidence", "source"),
]


def items() -> list[dict]:
    changes, pop = load_changes(), Population()
    steps, _ = build()
    out = []
    for (a, b), (links, reviews) in steps.items():
        if not reviews or b <= 2014 or a > b:
            # 2014 年以前沒有逐里人口、2024 年之後依界圖判斷，審查頁都列不出依據
            continue
        current = load_villages(b)
        for r in sorted(reviews, key=lambda r: r.old.code):
            old = r.old
            dates = sorted(
                {
                    c.date
                    for c in changes
                    if c.town == old.town
                    and c.part != "rename"
                    and YEARS[a].date < c.date <= YEARS[b].date
                }
            )
            m0, m1 = pop.around(dates[0], old.town)[0], pop.around(dates[-1], old.town)[1]
            before, after = pop.data[m0][old.town], pop.data[m1][old.town]

            def row(v: Village, before: dict = before, after: dict = after) -> dict:
                name = canonical(v.name)
                return {
                    "code": v.code,
                    "name": v.name,
                    "before": before.get(name),
                    "after": after.get(name),
                }

            # 已確定會流入候選里的其他舊里，審查時要先扣掉
            wanted = {v.id for v in r.options}
            inflow = [
                {"from": k.old.name, "to": k.new.name, "weight": k.weight}
                for k in links
                if k.new.id in wanted and k.old.name != k.new.name
            ]
            out.append(
                {
                    "year": a,
                    "next": b,
                    "code": old.code,
                    "name": old.name,
                    "town": old.town,
                    "people": before[canonical(old.name)],
                    "dates": dates,
                    "months": [m0, m1],
                    "reason": r.reason,
                    "sources": [s for s in r.evidence.split("；") if s],
                    "options": [v.code for v in r.options],
                    "inflow": inflow,
                    "villages": [
                        row(v)
                        for v in sorted(current.values(), key=lambda v: v.code)
                        if v.town == old.town
                    ],
                }
            )
    return out


def main() -> None:
    decided = []
    if MANUAL.exists():
        with MANUAL.open(encoding="utf-8-sig") as f:
            decided = [{c: r[c] for c in COLUMNS} for r in csv.DictReader(f)]
    found = items()
    data = json.dumps({"columns": COLUMNS, "items": found, "decided": decided}, ensure_ascii=False)
    page = PAGE.read_text("utf-8").replace("/*DATA*/null", data.replace("<", "\\u003c"))
    out = OUT / "review.html"
    out.write_text(page, "utf-8")
    print(
        f"待審 {len(found)} 筆，已決定 {len({(r['from_year'], r['from_code']) for r in decided})}"
    )
    print(f"→ {out}")


if __name__ == "__main__":
    main()
