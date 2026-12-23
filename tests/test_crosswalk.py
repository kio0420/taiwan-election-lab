import csv
import json
from pathlib import Path

import pytest

from pipeline.crosswalk import build, check
from pipeline.crosswalk.build import Change, Link, Population, Village, compose, resolve
from pipeline.crosswalk.flows import solve
from pipeline.crosswalk.tainan import members
from pipeline.elections import YEARS
from pipeline.fetch.download import ris_error
from pipeline.names import canonical


def village(name: str, year: int = 2020) -> Village:
    return Village(f"{name}@{year}", name, name, "某縣某鎮")


def change(old: str, new: str, part: str = "part", official: bool = True) -> Change:
    return Change("2021-09-01", "某縣某鎮", old, new, part, official, "公告")


def run(items: list[Change], before: dict[str, int], after: dict[str, int]):
    pop = Population.__new__(Population)
    pop.data = {202108: {"某縣某鎮": before}, 202109: {"某縣某鎮": after}}
    return resolve(build.town_change("某縣某鎮", items, pop))


def test_split_uses_population_shares():
    shares, review = run(
        [change("甲", "甲"), change("甲", "乙")], {"甲": 1000}, {"甲": 600, "乙": 400}
    )
    assert not review
    assert shares["甲"].method == "split_pop"
    assert shares["甲"].weights == pytest.approx({"甲": 0.6, "乙": 0.4})


def test_new_village_from_two_old_ones_is_solved():
    items = [change(*p) for p in [("甲", "甲"), ("甲", "丙"), ("乙", "乙"), ("乙", "丙")]]
    shares, _ = run(items, {"甲": 1000, "乙": 2000}, {"甲": 700, "乙": 1500, "丙": 800})
    assert shares["甲"].weights == pytest.approx({"甲": 0.7, "丙": 0.3})
    assert shares["乙"].weights == pytest.approx({"乙": 0.75, "丙": 0.25})


def test_interlocked_flows_are_not_guessed():
    edges = {(a, b) for a in "甲乙" for b in "丙丁"}
    assert set(solve(edges, set(), {"甲": 100, "乙": 100}, {"丙": 120, "丁": 80}).values()) == {
        None
    }
    _, review = run([change(*e) for e in edges], {"甲": 1000, "乙": 1000}, {"丙": 1200, "丁": 800})
    assert review.keys() == {"甲", "乙"}


def test_merge_and_unchanged_neighbour():
    items = [change("甲", "丙", "whole"), change("乙", "丙", "whole")]
    shares, review = run(items, {"甲": 500, "乙": 600, "丁": 900}, {"丙": 1101, "丁": 903})
    assert not review
    assert (shares["甲"].method, shares["甲"].confidence) == ("merge", "high")
    assert shares["丁"].method == "code_name"


def test_unannounced_jump_goes_to_review():
    items = [change("甲", "甲"), change("甲", "乙")]
    _, review = run(items, {"甲": 1000, "丁": 2000}, {"甲": 600, "乙": 400, "丁": 2600})
    assert review.keys() == {"丁"}


def test_population_that_does_not_balance_goes_to_review():
    _, review = run(
        [change("甲", "甲"), change("甲", "乙")], {"甲": 5000}, {"甲": 4000, "乙": 2000}
    )
    assert review.keys() == {"甲"}


def test_swapped_boundary_is_net_movement_with_low_confidence():
    items = [change("甲", "甲", "whole"), change("乙", "乙", "whole"), change("甲", "乙", "adjust")]
    shares, _ = run(items, {"甲": 1000, "乙": 1000}, {"甲": 800, "乙": 1200})
    assert shares["甲"].weights == pytest.approx({"甲": 0.8, "乙": 0.2})
    assert shares["甲"].confidence == "low"
    assert shares["乙"].weights == {"乙": 1.0}


def test_compose_multiplies_and_drops_unresolved():
    a, b, c, d = village("甲", 2016), village("甲", 2018), village("乙", 2018), village("丙")
    first = [
        Link(a, b, 0.6, "split_pop", "medium", "x"),
        Link(a, c, 0.4, "split_pop", "medium", "x"),
    ]
    second = [Link(b, d, 1.0, "merge", "high", "y"), Link(c, d, 1.0, "code_name", "low", "z")]
    links, lost = compose([first, second])
    assert not lost
    assert [(k.weight, k.method, k.confidence) for k in links] == [(1.0, "split_pop", "low")]
    assert compose([first, second[:1]]) == ([], {a.id})


@pytest.mark.parametrize(
    "bad",
    [
        {"weight": "0.5"},
        {"source": " "},
        {"to_code": "丁"},
        {"confidence": "低"},
        {"from_name": "乙"},
    ],
)
def test_manual_decisions_are_checked(bad):
    row = {
        **{"from_name": "甲", "to_code": "丙", "to_name": "丙", "weight": "1"},
        **{"confidence": "low", "source": "公告"},
    }
    new = {"丙": village("丙")}
    assert build.manual_links(village("甲"), [row], new)[0].method == "manual"
    with pytest.raises(ValueError):
        build.manual_links(village("甲"), [row | bad], new)


def test_checker_catches_bad_tables():
    row = {
        **{"from_id": "a", "to_id": "x", "weight": "0.9", "method": "merge"},
        **{"confidence": "high", "source": "s", "from_year": "2016", "from_name": "甲"},
    }
    errors = "".join(check.structure("t", [row], {"a", "b"}, {"x"}, set()))
    assert "權重" in errors and "不可為 high" in errors and "沒有對應" in errors


def test_tainan_table_text():
    assert members("丙里", "甲里、乙里(部分)，另與丁里進行里界調整") == [
        ("甲里", "whole"),
        ("乙里", "part"),
        ("丁里", "adjust"),
    ]


def test_server_busy_message_is_not_data():
    busy = json.dumps({"responseCode": "OD-0105-E", "responseMessage": "連線數已達上限"})
    assert ris_error(busy.encode()) == "連線數已達上限"
    assert ris_error('\ufeff{"responseCode":"OD-0101-S"}'.encode()) is None


def test_private_characters_match():
    assert canonical("公\U000fb56f里") == canonical("公塭里")


def test_change_tables_are_well_formed():
    with build.CHANGES.open(encoding="utf-8") as f:
        rows = list(csv.DictReader(f))
    assert {r["part"] for r in rows} == {"whole", "part", "boundary", "rename", "none"}
    assert {r["source_type"] for r in rows} == {"official", "press", "reference"}
    assert all(r["source"].startswith("https://") for r in rows)


@pytest.mark.skipif(
    not Path("data/interim/population.parquet").exists()
    or not (build.OUT / "crosswalk.csv").exists(),
    reason="沒有本機資料",
)
def test_real_tables():
    rows = check.read("crosswalk.csv")
    find = {(r["from_year"], r["from_name"], r["to_name"]): r for r in rows}
    # 公告：一心、萬年合併為一心里
    assert find["2020", "屏東縣屏東市萬年里", "屏東縣屏東市一心里"]["method"] == "merge"
    # 代碼互換的兩里要依名稱對應
    assert ("2014", "臺南市安南區公塭里", "臺南市安南區公塭里") in find
    # 官方門牌對照：興福里由忠福里分出
    assert ("2020", "桃園市中壢區忠福里", "桃園市中壢區興福里") in find
    assert len(YEARS) - 1 == len({r["from_year"] for r in rows})
