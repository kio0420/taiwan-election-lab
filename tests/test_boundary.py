"""界圖還原：合併規則、鄰接，以及發布的成果檔。"""

import csv
import gzip
import json
from pathlib import Path
from types import SimpleNamespace

import pytest

from pipeline.boundary import OUT, SHAPES, Groups, combine, neighbours
from pipeline.names import same_village
from pipeline.publish.web import village_shapes


def test_groups_join_transitively():
    g = Groups("abcd")
    g.join("ab")
    g.join("bc")
    assert g.find("a") == g.find("c") != g.find("d")


def test_new_village_goes_back_to_its_origin():
    found = combine({"a", "b", "n"}, {"a", "b"}, {"n": {"a": 0.99, "b": 0.01}})
    assert found == {("a",): ["a", "n"], ("b",): ["b"]}


def test_abolished_village_rebuilt_from_its_parts():
    found = combine({"b", "n", "m"}, {"a", "b"}, {"n": {"a": 1.0}, "m": {"a": 0.98}})
    assert found == {("a",): ["m", "n"], ("b",): ["b"]}


def test_regrouped_villages_cannot_be_separated():
    # n 取自 a、b 兩里；x 併入 c
    shares = {"n": {"a": 0.6, "b": 0.4}, "c": {"x": 1.0}}
    found = combine({"a", "b", "c", "n"}, {"a", "b", "c", "x"}, shares)
    assert found == {("a", "b"): ["a", "b", "n"], ("c", "x"): ["c"]}


def test_new_village_without_origin_stops():
    with pytest.raises(ValueError, match="找不到"):
        combine({"a", "n"}, {"a"}, {"n": {"a": 0.01}})


def test_neighbours_need_a_shared_line():
    def square(x, y):
        ring = [(x, y), (x + 9, y), (x + 9, y + 9), (x, y + 9), (x, y)]
        return SimpleNamespace(exterior=SimpleNamespace(coords=ring), interiors=[])

    # c 和 a 只有一個角相接
    shapes = {"a": square(0, 0), "b": square(9, 0), "c": square(9, 9)}
    assert neighbours(shapes) == [("a", "b"), ("b", "c")]


def test_official_bracketed_characters():
    assert same_village("灰磘里", "灰[磘]里")
    assert same_village("瓊埔村", "[欍]埔村")
    assert not same_village("龍水里", "龍[山]里")


def test_shapes_of_an_earlier_year():
    after = {"a": {"a", "n"}, "b": {"b"}, "x": {"y"}, "p": {"p", "q"}, "q": {"q"}, "g": {"g"}}
    after |= {"h": {"h", "i"}}
    groups = {"g": ["g", "z"], "h": ["h", "i"]}
    shapes, why = village_shapes(["a", "b", "x", "p", "q", "g", "h", "lost"], after, groups)
    # 分出去的合回來、改代碼的用新圖形、整組都屬於同一里時可用整組的圖形
    assert shapes == {"a": ["a", "n"], "b": ["b"], "x": ["y"], "h": ["h"]}
    assert set(why) == {"p", "q", "g", "lost"}


def test_published_boundary():
    data = json.loads(gzip.decompress(SHAPES.read_bytes()))
    in_groups = [c for m in data["groups"].values() for c in m]
    codes = (set(data["villages"]) - set(data["groups"])) | set(in_groups)
    assert len(codes) == 7748
    assert len(in_groups) == len(set(in_groups))
    assert len(data["counties"]) == 22
    assert len(data["towns"]) == 368
    assert all(data["villages"].values())
    assert {c for pair in data["touch"] for c in pair} <= set(data["villages"])
    with (OUT / "merges.csv").open(encoding="utf-8") as f:
        apart = {r["codes_2024"] for r in csv.DictReader(f) if r["result"] == "無法分開"}
    assert apart == {"、".join(m) for m in data["groups"].values()}
    villages = Path("data/interim/2024/villages.parquet")
    if villages.exists():
        import polars as pl

        assert codes == set(pl.read_parquet(villages)["code"])
