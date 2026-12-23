import pytest

from pipeline.parse.cec_2024 import contest_id, expand_villages, fix_name, station_id, village_code

TOWN = {"甲里": "10008090001", "乙里": "10008090002", "丙里": "10008090003"}


def row(village, box="0224"):
    return ["10", "008", "01", "090", village, box]


def test_ids():
    r = row("0001")
    assert contest_id("ly_district", r) == "2024-ly_district-10008-01"
    assert contest_id("president", r) == "2024-president"
    assert station_id(r) == "2024-10008-0224"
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


def test_unknown_merged_village_is_an_error():
    with pytest.raises(ValueError):
        expand_villages(row("0A01"), "甲里、丁里", TOWN)


def test_unmapped_private_use_character_is_an_error():
    assert fix_name("\ue006南里", {0xE006: "塭"}) == "塭南里"
    with pytest.raises(ValueError):
        fix_name("\ue02d里", {})
