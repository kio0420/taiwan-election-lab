"""2026 年：整理檔的解析、換算回 2024 年的村里。單元測試用合成數字。"""

import json
from pathlib import Path

import pytest

from pipeline.crosswalk import later
from pipeline.crosswalk.model import Village
from pipeline.parse.y2026 import OwnerFile, same_places
from pipeline.publish import village
from tests.test_village_profile import A, C, D, pair, web  # noqa: F401


def places(year, names):
    return {c: Village(f"{c}@{year}", c, n, "測試鄉") for c, n in names.items()}


def test_place_names_ignore_order_and_variants():
    assert same_places("甲里、三峯里", "三峰里、甲里")
    assert not same_places("甲里", "甲里、乙里")
    assert same_places("甲里", "甲里、乙里", short=True)
    # 只容許少寫，不容許寫錯
    assert not same_places("丙里", "甲里、乙里", short=True)


def test_owner_file_columns():
    stations = {"town": ["東區"], "village": ["甲里"], "st": ["7"], "votes": [[3, 4]]}
    stations |= {"valid": [7], "invalid": [1], "cast": [8], "electors": [10]}
    totals = {"town": ["東區"], "votes": [[3, 4]], "valid": [7]}
    data = {"cands": [], "stations": stations, "towns": totals, "total": {}}
    f = OwnerFile(Path("x"), "10001", "00", data)
    assert f.rows() == [(1, "東區", "甲里", "0007", [7, 1, 8, 10], [3, 4])]
    assert f.towns == [{"town": "東區", "votes": [3, 4], "valid": 7}]


def test_later_villages_go_back_to_the_base_year():
    base = places(2024, {"1": "甲里", "2": "乙里", "3": "丙里", "4": "丁里"})
    now = places(
        2026, {"1": "甲里", "5": "新里", "2": "乙里", "3": "丙里", "6": "合里", "4": "丁里"}
    )
    changes = [
        {"codes_2024": "1", "codes_2026": "1、5", "overlap": "新里←甲里100%"},
        {"codes_2024": "2、3", "codes_2026": "2、3、6", "overlap": "合里←乙里50%、丙里50%"},
    ]
    links, reviews = later.step(now, base, changes, ({"4@2026": 100}, {"4@2024": 100}))
    assert {(k.old.code, k.new.code, k.weight) for k in links} == {
        ("1", "1", 1.0),
        ("5", "1", 1.0),
        ("4", "4", 1.0),
    }
    assert {r.old.code for r in reviews} == {"2", "3", "6"}
    with pytest.raises(ValueError, match="沒有這些村里"):
        later.step(now, base, changes[1:], ({}, {}))


def test_profile_adds_the_split_villages_back(web, monkeypatch):  # noqa: F811
    monkeypatch.setattr(village, "YEARS", {2020: None, 2024: None, 2026: None})
    e = "10001010009"
    for path in (web / "2024").rglob("*.json"):
        text = path.read_text("utf-8")
        village.dump(web / "2026" / path.relative_to(web / "2024"), json.loads(text))
    names = {A: "甲里", e: "戊里", C: "丙里", D: "丁里"}
    village.dump(web / "2026/villages.json", {"10001": names})
    row = {"t": "10001010", "m": False, "e": 200, "c": 110, "v": 100, "i": 10}
    rows = [row | {"n": c, "g": [c], "r": {"0": 60, "1": 40}} for c in names]
    village.dump(web / "2026/results/president/10001.json", rows)
    back = [pair(2026, c, c, 1.0, "code_name") for c in (C, D)]
    back += [pair(2026, A, A, 1.0), pair(2026, e, A, 1.0)]
    old = village.rows_of
    monkeypatch.setattr(village, "rows_of", lambda n: old(n) + (back if n != "review.csv" else []))
    assert village.main(web) == []
    town = json.loads((web / "profile/10001010.json").read_text("utf-8"))["villages"]
    assert town[A]["years"]["2026"]["r"]["president"][2] == 200
    assert [(x["to"], x["m"]) for x in town[A]["log"] if x["y"] == [2024, 2026]] == [
        ("甲里", "keep"),
        ("戊里", "separate"),
    ]
    assert town[C]["years"]["2026"]["s"] == "same"
    links = json.loads((web / "profile/links.json").read_text("utf-8"))
    assert links["2026"] == {e: [A]}
