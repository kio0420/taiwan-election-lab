"""戶政司逐里人口：讀出（年月, 區域代碼或鄉鎮名, 里名, 人數）。"""

import gzip
import json
from pathlib import Path

import polars as pl

RAW = Path("data/raw/ris")
OUT = Path("data/interim/population.parquet")


def month(path: Path) -> tuple[int, str]:
    """民國年月 10701 → 201801。"""
    ym = int(path.name.split("-")[0])
    return ym + 191100, path.name


def read(path: Path) -> list[dict]:
    data = json.loads(gzip.decompress(path.read_bytes()).decode("utf-8-sig"))
    when, name = month(path)
    if data["responseCode"] != "OD-0101-S":
        raise ValueError(f"{name} 沒有資料：{data['responseMessage']}")
    return [
        {
            "month": when,
            "code": r.get("district_code"),
            "town": r["site_id"].replace(" ", "").replace("　", ""),
            "village": r["village"].strip(),
            "people": int(r["people_total"]),
            "total": int(data["totalDataSize"]),
        }
        for r in data["responseData"]
    ]


def main() -> None:
    frame = pl.DataFrame(
        [r for p in sorted(RAW.glob("*.json.gz")) for r in read(p)], infer_schema_length=None
    )
    short = frame.group_by("month").agg(pl.len(), pl.col("total").first())
    if (bad := short.filter(pl.col("len") != pl.col("total"))).height:
        raise ValueError(f"人口檔列數與 totalDataSize 不符：{bad.rows()}")
    OUT.parent.mkdir(parents=True, exist_ok=True)
    frame.drop("total").sort("month", "town", "village").write_parquet(OUT)
    print(f"{short.height} 個月，{frame.height:,} 列 → {OUT}")


if __name__ == "__main__":
    main()
