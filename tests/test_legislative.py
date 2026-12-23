import json

import pytest

from pipeline.fetch.profile import VOTEDATA
from pipeline.publish.legislative import OUT, percent, render

# 中選會公布的不分區席次（SPEC §5.3）。
# 1 國民黨、16 民進黨、90 親民黨、95 台聯、267 時代力量、350 民眾黨
EXPECTED = {
    2008: {1: 20, 16: 14},
    2012: {1: 16, 16: 13, 95: 3, 90: 2},
    2016: {16: 18, 1: 11, 90: 3, 267: 2},
    2020: {16: 13, 1: 13, 350: 5, 267: 3},
    2024: {16: 13, 1: 13, 350: 8},
}


def test_percent_rounds_half_up_at_fifth_decimal():
    assert percent(1, 3) == "33.3333"
    assert percent(2, 3) == "66.6667"
    assert percent(1, 2_000_000) == "0.0001"  # 0.00005 進位


def test_published_seats_match_spec():
    data = {e["year"]: e["parties"] for e in json.loads(OUT.read_text("utf-8"))}
    assert {y: {p["id"]: p["list"] for p in ps if p["list"]} for y, ps in data.items()} == EXPECTED
    for parties in data.values():
        assert sum(p["district"] + p["indigenous"] + p["list"] for p in parties) == 113


@pytest.mark.skipif(not VOTEDATA.exists(), reason="沒有原始檔")
def test_published_file_is_up_to_date():
    assert render() == OUT.read_text("utf-8")
