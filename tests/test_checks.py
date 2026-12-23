import polars as pl

from pipeline.validate import checks

# 合成數字，只用來測邏輯。
TURNOUT = pl.DataFrame(
    {
        "station_id": ["s1", "s2"],
        "contest_id": ["c", "c"],
        "valid": [5, 3],
        "invalid": [1, 0],
        "ballots_cast": [6, 3],
        "eligible": [10, 3],
    }
)
RESULTS = pl.DataFrame(
    {"station_id": ["s1", "s1", "s2"], "contest_id": ["c"] * 3, "votes": [2, 3, 3]}
)


def test_clean_data_passes():
    assert checks.candidate_sum(RESULTS, TURNOUT) == []
    assert checks.turnout_identity(TURNOUT) == []
    assert checks.unique_keys(TURNOUT, ["station_id"]) == []


def test_one_vote_off_is_caught():
    broken = TURNOUT.with_columns(valid=pl.Series([4, 3]))
    assert len(checks.candidate_sum(RESULTS, broken)) == 1
    assert len(checks.turnout_identity(broken)) == 1


def test_missing_station_is_caught_on_either_side():
    assert len(checks.candidate_sum(RESULTS.head(2), TURNOUT)) == 1
    assert len(checks.candidate_sum(RESULTS, TURNOUT.head(1))) == 1


def test_more_ballots_than_voters_is_caught():
    broken = TURNOUT.with_columns(eligible=pl.Series([5, 3]))
    assert len(checks.turnout_identity(broken)) == 1


def test_official_mismatch_and_missing_rows_are_caught():
    ours = pl.DataFrame({"a": ["x", "y"], "votes": [1, 2]})
    assert checks.matches_official(ours, ours, ["a"]) == []
    other = pl.DataFrame({"a": ["x", "z"], "votes": [9, 2]})
    assert len(checks.matches_official(ours, other, ["a"])) == 3


def test_dangling_reference_is_caught():
    child = pl.DataFrame({"k": ["1", "2"]})
    assert len(checks.references(child, child.head(1), "k")) == 1
