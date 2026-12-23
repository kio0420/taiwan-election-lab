"""整理 2008–2024 立委選舉的全國政黨票與各黨席次，供選制引擎與回歸測試使用。

輸出 data/published/legislative_elections.json（進 git；CI 沒有原始檔也能測試）。
"""

import json
import sys
from collections import Counter
from pathlib import Path

from pipeline.fetch.profile import VOTEDATA, is_zero, read

OUT = Path("data/published/legislative_elections.json")
ELECTIONS = {
    # 年份: (投票日, 資料夾, 區域, 平地原住民, 山地原住民)
    2008: ("2008-01-12", "2008立委", "區域", "平原", "山原"),
    2012: ("2012-01-14", "20120114-總統及立委", "區域立委", "平地立委", "山地立委"),
    2016: ("2016-01-16", "2016總統立委", "區域立委", "平地立委", "山地立委"),
    2020: ("2020-01-11", "2020總統立委", "區域立委", "平地立委", "山地立委"),
    2024: ("2024-01-13", "2024總統立委", "區域立委", "平地立委", "山地立委"),
}
DISTRICT_SEATS, INDIGENOUS_SEATS, LIST_SEATS = 73, 6, 34


def table(folder: Path, name: str) -> list[list[str]]:
    """2016 年的檔名帶有 _T1 之類的後綴。"""
    paths = [p for p in folder.glob("*.csv") if p.stem.split("_")[0] == name]
    if len(paths) != 1:
        raise ValueError(f"{folder} 應有一個 {name}，找到 {len(paths)} 個")
    return read(paths[0])


def winners(folder: Path) -> Counter[int]:
    """各黨當選人數。欄位：…、號次、姓名、政黨、性別、生日、年齡、出生地、學歷、現任、當選、副手。"""
    return Counter(int(r[7]) for r in table(folder, "elcand") if r[14] == "*")


def percent(part: int, whole: int) -> str:
    """百分比到小數第 4 位，第 5 位四捨五入，格式與 elretks 相同。"""
    units = (part * 1_000_000 * 2 + whole) // (whole * 2)
    return f"{units // 10_000}.{units % 10_000:04d}"


def check(condition: bool, message: str) -> None:
    if not condition:
        raise ValueError(message)


def build(year: int) -> dict:
    date, root, district, lowland, highland = ELECTIONS[year]
    base = VOTEDATA / root
    party_list = base / "不分區政黨"

    number_to_party = {r[5]: int(r[7]) for r in table(party_list, "elcand")}
    names = {int(r[0]): r[1] for r in table(party_list, "elpaty")}
    votes: Counter[int] = Counter()
    nation: Counter[int] = Counter()
    for r in table(party_list, "elctks"):
        if not is_zero(r[5]):
            votes[number_to_party[r[6]]] += int(r[7])
        elif is_zero(r[0]):
            nation[number_to_party[r[6]]] += int(r[7])
    check(votes == nation, f"{year} 政黨票的投票所加總與全國列不符")

    # elretks：政黨、得票率、達門檻政黨間的得票率、名單人數、當選人數
    # 有些年份也列出沒有登記政黨票的政黨，這些列必須全為 0
    rows = {int(r[0]): r for r in table(party_list, "elretks")}
    official = {p: r for p, r in rows.items() if p in votes}
    unlisted = [r for p, r in rows.items() if p not in votes]
    check(not any(float(x) for r in unlisted for x in r[1:]), f"{year} 未登記的政黨有數字")
    check(official.keys() == votes.keys(), f"{year} elretks 的政黨與得票檔不符")
    qualified = sum(n for p, n in votes.items() if float(official[p][2]) > 0)
    for p, r in official.items():
        check(percent(votes[p], votes.total()) == r[1], f"{year} 政黨 {p} 得票率不符")
        if float(r[2]) > 0:
            check(percent(votes[p], qualified) == r[2], f"{year} 政黨 {p} 分配比率不符")
    candidates = table(party_list, "elrepm")
    sizes = Counter(int(r[0]) for r in candidates)
    # * 當選；! 因婦女保障名額當選；- 因此未當選
    elected = Counter(int(r[0]) for r in candidates if r[9] in ("*", "!"))
    list_seats = {p: int(r[4]) for p, r in official.items() if int(r[4])}
    check(dict(elected) == list_seats, f"{year} 不分區當選人名單與席次表不符")
    check(sizes == {p: int(r[3]) for p, r in official.items()}, f"{year} 名單人數不符")
    check(sum(list_seats.values()) == LIST_SEATS, f"{year} 不分區席次不是 {LIST_SEATS}")

    districts = winners(base / district)
    indigenous = winners(base / lowland) + winners(base / highland)
    check(districts.total() == DISTRICT_SEATS, f"{year} 區域當選人數不符")
    check(indigenous.total() == INDIGENOUS_SEATS, f"{year} 原住民當選人數不符")

    ids = sorted(votes.keys() | districts.keys() | indigenous.keys())
    return {
        "year": year,
        "date": date,
        "source": f"data.gov.tw/13119 votedata.zip voteData/{root}",
        "parties": [
            {
                "id": p,
                "name": names[p],
                "votes": votes.get(p, 0),
                "listSize": sizes.get(p, 0),
                "district": districts.get(p, 0),
                "indigenous": indigenous.get(p, 0),
                "list": list_seats.get(p, 0),
            }
            for p in ids
        ],
    }


def render() -> str:
    elections = [build(year) for year in ELECTIONS]
    return json.dumps(elections, ensure_ascii=False, indent=1) + "\n"


def main() -> int:
    text = render()
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(text, "utf-8")
    print(f"{len(ELECTIONS)} 屆立委選舉 → {OUT}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
