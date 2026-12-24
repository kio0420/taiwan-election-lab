"""2009 至 2012 年的檔案用中選會自訂代碼。依「縣市＋鄉鎮＋村里」名稱轉成 2014 年檔案的戶政代碼。

2014 年已沒有的村里（裁併或改名）查不到戶政代碼，由本專案編 901 起的代碼，只供內部識別。
"""

from collections import defaultdict
from functools import cache

from pipeline.elections import YEARS, Year
from pipeline.names import canonical
from pipeline.parse.source import Row, fix_name, load_pua, read_rows, table

FIRST_OWN = 901  # 戶政村里碼到 2024 年最大是 126，不會重疊
RENAMED = {"桃園縣": "桃園市"}
NATION = "00000"


def base_rows(year: Year) -> dict[str, list[Row]]:
    return {
        f: [r for _, r in read_rows(table(year.source / f, "elbase"))]
        for folders in year.folders.values()
        for f in folders
    }


class Names:
    """一個資料夾的行政區名稱；鍵是檔案裡的代碼。"""

    def __init__(self, rows: list[Row]):
        self.county, self.town, self.village = {}, {}, {}
        for r in rows:
            if r[4].strip("0"):
                self.village[(r[0], r[1], r[3], r[4])] = r[5]
            elif r[3].strip("0"):
                self.town[(r[0], r[1], r[3])] = r[5]
            elif not r[2].strip("0"):
                self.county[(r[0], r[1])] = r[5]

    def places(self):
        """（縣市, 鄉鎮, 村里）名稱；跨村里投票所拆成各個村里。"""
        for key, name in sorted(self.village.items()):
            for part in name.split("、"):
                yield self.county[key[:2]], self.town[key[:3]], part


@cache
def codes() -> tuple[dict[str, str], dict[tuple[str, str], str], dict[tuple[str, str], str]]:
    """（縣市名: 5 碼）、（(縣市碼, 鄉鎮名去掉末字): 8 碼）、（(鄉鎮碼, 村里名去掉末字): 11 碼）。

    末字會變：桃園縣 2014 年底升格後鄉、鎮、市改成區，村改成里。
    """
    county: dict[str, str] = {}
    town: dict[tuple[str, str], str] = {}
    village: dict[tuple[str, str], str] = {}

    def add(table: dict, key, code: str) -> None:
        if table.setdefault(key, code) != code:
            raise ValueError(f"同名但代碼不同：{key} {table[key]} {code}")

    known = [Names(rows) for rows in base_rows(YEARS[2014]).values()]
    for n in known:
        for (a, b), name in n.county.items():
            add(county, RENAMED.get(name, name), a + b)
        for (a, b, t), name in n.town.items():
            if "選" not in name:
                add(town, (a + b, name[:-1]), a + b + t)
    pua = load_pua(2014)
    for n in known:
        for (a, b, t, v), raw in n.village.items():
            name = fix_name(raw, pua)
            if "、" not in name:
                add(village, (a + b + t, canonical(name)[:-1]), a + b + t + v[1:])

    gone: dict[str, set[str]] = defaultdict(set)
    for year in YEARS.values():
        if year.legacy:
            for rows in base_rows(year).values():
                for c, t, v in Names(rows).places():
                    place = town[(county[RENAMED.get(c, c)], t[:-1])]
                    if (place, canonical(v)[:-1]) not in village:
                        gone[place].add(canonical(v)[:-1])
    for place, names in gone.items():
        for i, name in enumerate(sorted(names)):
            village[(place, name)] = f"{place}{FIRST_OWN + i}"
    return county, town, village


class Recoder:
    """把一個資料夾的各列換成戶政代碼。跨村里投票所的村里碼改成 M 開頭，不會被當成單一村里。"""

    def __init__(self, rows: list[Row]):
        self.names = Names(rows)
        self.counties, self.towns, self.villages = codes()

    def village(self, town: str, name: str) -> str:
        return self.villages[(town, canonical(name)[:-1])]

    def __call__(self, r: Row) -> Row:
        name = self.names.county.get((r[0], r[1]))
        if name in (None, "全國"):
            if (r[0] + r[1]).strip("0"):
                raise ValueError(f"縣市代碼沒有名稱：{r[:6]}")
            return r
        code = self.counties[RENAMED.get(name, name)]
        out = [code[:2], code[2:], *r[2:]]
        if r[3].strip("0"):
            town = self.towns[(code, self.names.town[(r[0], r[1], r[3])][:-1])]
            out[3] = town[5:]
            if r[4].strip("0"):
                place = self.names.village[(r[0], r[1], r[3], r[4])]
                merged = "、" in place
                out[4] = "M" + r[4][1:] if merged else "0" + self.village(town, place)[8:]
        return out
