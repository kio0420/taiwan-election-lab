from pipeline.fetch.profile import clean, level, rollup_mismatches

# 合成數字，只用來測邏輯，不是真實選舉資料。
A = ("63", "000", "01", "010", "0001", "1", "1")
B = ("63", "000", "01", "010", "0001", "2", "1")


def test_clean_strips_leading_apostrophe():
    assert clean("'0001") == "0001"
    assert clean("9.98 ") == "9.98"


def test_level():
    assert level(A) == "station"
    assert level(("63", "000", "01", "010", "A001", "0000")) == "village"
    assert level(("63", "000", "01", "010", "0000", "0")) == "town"
    assert level(("63", "000", "01", "000", "0000", "0")) == "district"
    assert level(("10", "002", "00", "000", "0000", "0")) == "county"
    assert level(("00", "000", "00", "000", "0000", "0")) == "nation"


def test_rollup_accepts_matching_summary_and_ignores_county_area_code():
    county = ("63", "000", "00", "000", "0000", "0", "1")
    assert not rollup_mismatches({A: 3, B: 4, county: 7})


def test_rollup_reports_one_vote_difference():
    village = ("63", "000", "01", "010", "0001", "0", "1")
    assert rollup_mismatches({A: 3, B: 4, village: 8}) == {"village": 1}


def test_rollup_sums_all_districts_for_whole_town_row():
    other = ("63", "000", "02", "010", "0002", "3", "1")
    town = ("63", "000", "00", "010", "0000", "0", "1")
    assert not rollup_mismatches({A: 3, B: 4, other: 5, town: 12})
