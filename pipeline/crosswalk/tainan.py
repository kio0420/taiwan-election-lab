"""把臺南市政府的《里鄰編組及調整情形一覽表》（37 區 PDF）轉成新舊里對照。

輸出 data/village_changes_tainan_2018.csv，一列一個（新里, 舊里）。需要 pdftotext（poppler）。
part：whole 整個里併入；part 只有部分併入；adjust 兩里之間調整里界，公告沒寫方向與人數。
"""

import csv
import re
import subprocess
from pathlib import Path

RAW = Path("data/raw/tainan")
OUT = Path("data/village_changes_tainan_2018.csv")
# 全案只有兩個實施日。新市區的 PDF 缺數字字形，抽出來是「7年月9日」，只可能是 1 月 29 日
DATES = {"107年1月29日": "2018-01-29", "107年4月30日": "2018-04-30", "7年月9日": "2018-01-29"}
# PDF 缺「頂」的字形，抽出來少一個字；該區沒有潭里，人口檔與得票檔都是潭頂里
MISSING_GLYPH = {("新市區", "潭里"): "潭頂里"}
WORD = re.compile(
    r'<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="[\d.]+" yMax="([\d.]+)">(.*?)</word>'
)


def rows(pdf: Path) -> list[tuple[str, str, str, str]]:
    """回傳（區, 新里, 舊里說明, 實施日期）。說明欄會折行，依垂直位置歸到最近的一列。"""
    html = subprocess.run(
        ["pdftotext", "-bbox-layout", str(pdf), "-"], capture_output=True, text=True, check=True
    ).stdout
    out = []
    for page in html.split("<page ")[1:]:
        words = [((float(y1) + float(y2)) / 2, float(x), w) for x, y1, y2, w in WORD.findall(page)]
        anchors = sorted(y for y, x, w in words if x < 105 and re.fullmatch(r".{1,2}區", w))
        cells: list[list[list[tuple[float, float, str]]]] = [[[], [], [], []] for _ in anchors]
        for y, x, w in words:
            if y < anchors[0] - 16 or y > anchors[-1] + 16 or re.search("頁|第$", w):
                continue
            row = min(range(len(anchors)), key=lambda i: abs(anchors[i] - y))
            column = sum(x >= edge for edge in (105, 180, 425))
            cells[row][column].append((round(y), x, w))
        out += [tuple("".join(w for _, _, w in sorted(c)) for c in row) for row in cells]
    return out


def members(new: str, text: str) -> list[tuple[str, str]]:
    main, adjust = [*re.split("另?與", text, maxsplit=1), ""][:2]
    out = []
    for name in re.split("[、，；]", main):
        if not name:
            continue
        found = re.fullmatch(r"(.+?里)(\(部分\)|（部分）|新設)?", name)
        if not found:
            raise ValueError(f"看不懂的舊里：{new} {text}")
        out.append((found[1], "part" if found[2] else "whole"))
    if adjust:
        names = adjust.removesuffix("進行里界調整").rstrip("。")
        out += [(n, "adjust") for n in names.split("、")]
    return out


def main() -> None:
    lines = []
    for pdf in sorted(RAW.glob("*.pdf")):
        for town, new, text, date in rows(pdf):
            effective = DATES[date]
            for old, part in members(new, text):
                names = (MISSING_GLYPH.get((town, n), n) for n in (new, old))
                lines.append([town, *names, part, effective, pdf.name])
    with OUT.open("w", encoding="utf-8", newline="") as f:
        writer = csv.writer(f, lineterminator="\n")
        writer.writerow(["town", "to", "from", "part", "date", "source"])
        writer.writerows(lines)
    print(len(lines), "列", len({(r[0], r[1]) for r in lines}), "個新里")


if __name__ == "__main__":
    main()
