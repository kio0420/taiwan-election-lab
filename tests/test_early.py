"""2009 至 2012 年：代碼轉換、投票日，以及只有選舉人數時的村里對應。"""

import pytest

from pipeline.crosswalk.early import TownRows, town_step
from pipeline.crosswalk.model import Village
from pipeline.elections import YEARS
from pipeline.parse.legacy import Names


def rows(**parts) -> TownRows:
    out = TownRows(dates={"2010-01-01"})
    for part, pairs in parts.items():
        out.parts[part] |= set(pairs)
    return out


def step(before: dict[str, int], after: dict[str, int], records: TownRows):
    """名稱都是「甲里」這種形式，鍵省略「里」。"""
    olds, news = (
        {n: Village(f"{n}@{y}", n, f"{n}里", "某縣某鎮") for n in d}
        for y, d in ((2010, before), (2012, after))
    )
    links, reviews = town_step(
        "某縣某鎮",
        olds,
        news,
        records,
        {f"{n}@2010": e for n, e in before.items()},
        {f"{n}@2012": e for n, e in after.items()},
    )
    found = {(k.old.code, k.new.code): (round(k.weight, 3), k.method, k.confidence) for k in links}
    return found, {r.old.code: sorted(v.code for v in r.options) for r in reviews}


def test_split_uses_electors_and_is_never_high():
    found, reviews = step(
        {"甲": 1000, "丙": 500}, {"甲": 600, "乙": 400, "丙": 510}, rows(split=["甲甲", "甲乙"])
    )
    assert not reviews
    assert found == {
        ("甲", "甲"): (0.6, "split_electors", "medium"),
        ("甲", "乙"): (0.4, "split_electors", "medium"),
        ("丙", "丙"): (1.0, "code_name", "medium"),
    }


def test_source_that_could_not_be_opened_is_low():
    records = rows(whole=["甲乙", "乙乙"])
    records.unopened.add("甲")
    found, _ = step({"甲": 400, "乙": 600}, {"乙": 1000}, records)
    assert found[("甲", "乙")] == (1.0, "merge", "low")
    assert found[("乙", "乙")] == (1.0, "merge", "medium")


def test_regrouping_without_flows_goes_to_review():
    found, reviews = step(
        {"甲": 900, "乙": 900},
        {"甲": 700, "乙": 600, "丙": 500},
        rows(mixed=["甲甲", "甲丙", "乙乙", "乙丙"]),
    )
    assert not found
    assert reviews == {"甲": sorted("丙甲"), "乙": sorted("丙乙")}


def test_town_with_unknown_adjustment_keeps_only_stable_villages():
    found, reviews = step(
        {"甲": 1000, "乙": 1000, "丙": 300}, {"甲": 1010, "乙": 1500}, rows(some=[("", "")])
    )
    assert found == {("甲", "甲"): (1.0, "code_name", "low")}
    assert reviews == {"乙": ["乙"], "丙": ["乙"]}


def test_unexplained_new_village_is_an_error():
    with pytest.raises(ValueError, match="沒有調整紀錄"):
        step({"甲": 1000}, {"甲": 600, "乙": 400}, TownRows())


def test_taoyuan_voted_with_the_counties_in_2009():
    year = YEARS[2010]
    assert year.date_of("68000010001") == year.date_of("10004") == "2009-12-05"
    assert year.date_of("65000") == "2010-11-27"


def test_names_of_merged_stations_are_listed_one_by_one():
    names = Names(
        [
            ["05", "001", "00", "000", "0000", "某縣"],
            ["05", "001", "00", "003", "0000", "某鎮"],
            ["05", "001", "00", "003", "0007", "甲里、乙里"],
        ]
    )
    assert list(names.places()) == [("某縣", "某鎮", "甲里"), ("某縣", "某鎮", "乙里")]
