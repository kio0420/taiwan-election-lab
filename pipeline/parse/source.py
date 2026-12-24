"""讀取中選會得票檔的共用函式。"""

import csv
import re
from pathlib import Path

PUA_MAP = Path("data/pua_map.csv")
PRIVATE_USE = re.compile("[\ue000-\uf8ff]")

Row = list[str]
Rows = list[tuple[int, Row]]


def read_rows(path: Path) -> Rows:
    """回傳（列號, 欄位）。列號從 1 起算。2014 年以前的代碼前有撇號。"""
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
