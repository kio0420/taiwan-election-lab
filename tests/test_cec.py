import polars as pl
import pytest

from pipeline.elections import YEARS
from pipeline.parse.cec import (
    Parser,
    contest_id,
    expand_villages,
    fix_name,
    station_id,
    village_code,
)
from pipeline.validate.run import check_ties

TOWN = {"甲里": "10008090001", "乙里": "10008090002", "丙里": "10008090003"}


def row(village, box="0224"):
    return ["10", "008", "01", "090", village, box]


def test_ids():
    r = row("0001")
    assert contest_id(2024, "ly_district", r) == "2024-ly_district-10008-01"
    assert contest_id(2024, "president", r) == "2024-president"
    assert contest_id(2022, "mayor", r) == "2022-mayor-10008"
    assert contest_id(2022, "township", r) == "2022-township-10008090"
    assert contest_id(2022, "rep_district", r) == "2022-rep_district-10008090-01"
    assert contest_id(2022, "village_chief", r) == "2022-village_chief-10008090001"
    assert station_id(2024, r) == "2024-10008-0224"
    assert station_id(2018, row("0001", "224")) == "2018-10008-0224"
    assert village_code(r) == "10008090001"


def test_merged_code_is_not_a_village():
    with pytest.raises(ValueError):
        village_code(row("0A01"))


def test_expand_villages():
    assert expand_villages(row("0001"), "甲里", TOWN) == (["10008090001"], "single")
    assert expand_villages(row("0A01"), "甲里、丙里", TOWN) == (
        ["10008090001", "10008090003"],
        "listed",
    )
    codes, method = expand_villages(row("0A01"), "各里平地、山地原住民", TOWN)
    assert (len(codes), method) == (3, "whole_town")
    codes, method = expand_villages(row("0999"), "東區各里平地、山地原住民", TOWN)
    assert (len(codes), method) == (3, "whole_town")


def test_merged_station_reusing_a_real_village_code():
    """2014、2018 年有合併投票所沿用其中一個村里的代碼，不能只看代碼。"""
    assert expand_villages(row("0003"), "甲里、乙里", TOWN)[0] == ["10008090001", "10008090002"]


def test_unknown_merged_village_is_an_error():
    with pytest.raises(ValueError):
        expand_villages(row("0A01"), "甲里、丁里", TOWN)


def test_unmapped_private_use_character_is_an_error():
    assert fix_name("\ue006南里", {0xE006: "塭"}) == "塭南里"
    with pytest.raises(ValueError):
        fix_name("\ue02d里", {})


def test_unmapped_character_in_a_person_name_is_marked_not_guessed():
    parser = Parser(YEARS[2018])
    assert parser.person("王\ue999明", {"src_file": "x", "src_line": 3}) == "王〓明"
    assert parser.unknown == [
        {"codepoint": "U+E999", "text": "王〓明", "src_file": "x", "src_line": 3}
    ]


@pytest.mark.parametrize(("votes", "seats", "ok"), [((5, 5), 1, True), ((5, 4), 1, False)])
def test_undecided_must_be_a_tie(votes, seats, ok):
    tables = {"station_results": pl.DataFrame({"candidate_id": ["a", "b"], "votes": votes})}
    undecided = pl.DataFrame({"contest_id": ["x", "x"], "candidate_id": ["a", "b"]})
    assert (check_ties(tables, undecided, {"x": seats}, {}) == []) is ok
