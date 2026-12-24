"""用合成數字確認網站檔案檢查抓得到錯誤。"""

import json

import polars as pl
import pytest

from pipeline.names import same_village
from pipeline.publish.web import check_files

KINDS = ("president", "ly_party")


@pytest.fixture
def web(tmp_path):
    station = {"n": "0001", "t": "63000010", "e": 10, "c": 6, "v": 5, "i": 1, "r": {"0": 3, "1": 2}}
    total = {k: station[k] for k in "ecvir"}
    for kind in KINDS:
        (tmp_path / f"results/{kind}").mkdir(parents=True)
        (tmp_path / f"results/{kind}/63000.json").write_text(json.dumps([station]))
        (tmp_path / f"results/{kind}.json").write_text(
            json.dumps({"00000": total, "63000": total, "63000010": total})
        )
    return tmp_path


TURNOUT = pl.DataFrame(
    [
        {"contest_id": f"2024-{k}", "eligible": 10, "ballots_cast": 6, "valid": 5, "invalid": 1}
        for k in KINDS
    ]
)


def test_consistent_files_pass(web):
    assert check_files(web, 2024, TURNOUT) == []


def test_one_vote_off_is_reported(web):
    path = web / "results/president/63000.json"
    path.write_text(path.read_text().replace('"0": 3', '"0": 4'))
    assert any("president 全國" in e for e in check_files(web, 2024, TURNOUT))


def test_difference_from_source_is_reported(web):
    assert check_files(web, 2024, TURNOUT.with_columns(valid=pl.lit(6)))


def test_shape_is_used_only_for_the_same_village():
    assert same_village("臺西村", "台西村")
    assert same_village("大園村", "大園里")
    assert not same_village("塩田里", "公塭里")
