"""村里檔案頁資料：合成數字。"""

import json

import pytest

from pipeline.publish import village

A, B, C, D = (f"1000101000{i}" for i in range(1, 5))


def pair(a, old, new, weight, method="merge", confidence="medium"):
    return {
        **{"from_id": f"{old}@x", "to_id": f"{new}@y", "weight": str(weight), "method": method},
        **{"confidence": confidence, "source": "公告", "from_year": str(a), "to_year": "2024"},
    }


@pytest.fixture
def web(tmp_path, monkeypatch):
    monkeypatch.setattr(village, "YEARS", {2020: None, 2024: None})
    names = {2020: {A: "甲里", B: "乙里", C: "丙里"}, 2024: {A: "甲里", C: "丙里", D: "丁里"}}
    for year, own in names.items():
        meta = {
            "contests": [{"id": "president", "options": [{"party": 1}, {"party": 16}]}],
            "parties": {"1": "一黨", "16": "二黨"},
        }
        village.dump(tmp_path / f"{year}/meta.json", meta)
        village.dump(tmp_path / f"{year}/villages.json", {"10001": own})
        row = {"t": "10001010", "m": False, "e": 200, "c": 110, "v": 100, "i": 10}
        rows = [row | {"n": c, "g": [c], "r": {"0": 60, "1": 40}} for c in own]
        village.dump(tmp_path / f"{year}/results/president/10001.json", rows)
        total = {"e": 600, "c": 330, "v": 300, "i": 30, "r": {"0": 180, "1": 120}}
        areas = {k: total for k in ("00000", "10001", "10001010")}
        village.dump(tmp_path / f"{year}/results/president.json", areas)
    links = [pair(2020, A, A, 0.75, "split_pop"), pair(2020, A, D, 0.25, "split_pop")]
    links.append(pair(2020, B, A, 1.0))
    review = [
        {
            **{"from_id": f"{C}@x", "from_year": "2020", "to_year": "2024", "source": ""},
            **{"reason": "不明", "candidates": "丙里"},
        }
    ]
    tables = {"crosswalk.csv": links, "crosswalk_latest.csv": links, "review.csv": review}
    monkeypatch.setattr(village, "rows_of", tables.__getitem__)
    return tmp_path


def test_converted_values_and_marks(web):
    assert village.main(web) == []
    town = json.loads((web / "profile/10001010.json").read_text("utf-8"))["villages"]
    entry = town[A]["years"]["2020"]
    assert entry["s"] == "converted"
    assert entry["r"]["president"] == [350, 192.5, 175, 17.5, {"1": 105, "16": 70}]
    assert town[D]["years"]["2020"]["r"]["president"][2] == 25
    assert town[C]["years"]["2020"] == {"s": "unresolved"}
    assert town[A]["years"]["2024"]["s"] == "same"
    assert [x["m"] for x in town[C]["log"]] == ["review"]


def test_links_point_to_every_possible_successor(web):
    village.main(web)
    links = json.loads((web / "profile/links.json").read_text("utf-8"))
    assert links == {"2020": {A: [A, D], B: [A]}}


def test_shared_station_counts_when_all_its_villages_became_one(web, monkeypatch):
    path = web / "2020/results/president/10001.json"
    rows = json.loads(path.read_text("utf-8"))
    shared = rows[0] | {"m": True, "n": "9", "g": [B, A]}
    path.write_text(json.dumps([*rows, shared]), "utf-8")
    village.main(web)
    read = web / "profile/10001010.json"
    entry = json.loads(read.read_text("utf-8"))["villages"][A]["years"]["2020"]
    assert entry["r"]["president"] == "merged"  # 甲里有一部分分出去，不能算

    links = [pair(2020, A, A, 1.0), pair(2020, B, A, 1.0)]
    old = village.rows_of
    monkeypatch.setattr(
        village, "rows_of", lambda name: old(name) if name == "review.csv" else links
    )
    village.main(web)
    entry = json.loads(read.read_text("utf-8"))["villages"][A]["years"]["2020"]
    assert entry["r"]["president"][2] == 300
