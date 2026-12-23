"""選區重畫資料：鄰接、投影與實際檔案。"""

import json
import math
from pathlib import Path

import pytest

from pipeline.publish.redraw import (
    Groups,
    check_official,
    merge_neighbours,
    neighbours,
    project,
    restore,
    unproject,
)

FILES = sorted(Path("apps/web/public/data/redraw").glob("*.json"))


def topo(shapes: dict[str, list[int]]) -> dict:
    return {
        "objects": {
            "villages": {
                "geometries": [
                    {"properties": {"VILLCODE": c}, "arcs": [arcs]} for c, arcs in shapes.items()
                ]
            }
        }
    }


def test_neighbours_need_a_shared_arc():
    found = neighbours(topo({"a": [0, 1], "b": [~1, 2], "c": [3]}))
    assert found == {"a": {"b"}, "b": {"a"}, "c": set()}


def test_lost_village_is_restored_and_false_contact_removed():
    # x 夾在 a、b 之間；簡化後 x 消失，a、b 變成直接相接
    main = {"a": {"b"}, "b": {"a", "c"}, "c": {"b"}}
    fine = {"a": {"x"}, "x": {"a", "b"}, "b": {"x", "c"}, "c": {"b"}}
    out = merge_neighbours(main, fine, {"x"})
    assert out == {"a": {"x"}, "x": {"a", "b"}, "b": {"x", "c"}, "c": {"b"}}


def test_projection_round_trip():
    for point in [(120.3, 22.6), (121.5, 25.1), (120.97, 23.6)]:
        assert unproject(*project(*point)) == pytest.approx(point)


def test_restore_uses_villages_present_in_both():
    places = [(120.2, 22.6), (121.5, 25.0), (120.6, 24.1), (121.0, 23.0)]
    square = [(0, 0), (0, 0.01), (0.01, 0.01), (0.01, 0), (0, 0)]
    real = {f"6{i}": [[[(x + a, y + b) for a, b in square]]] for i, (x, y) in enumerate(places)}

    def flat(p):
        u, v = project(*p)
        return u * 10000 + 300, -v * 10000 + 200

    fine = {c: [[[flat(p) for p in ring] for ring in part] for part in s] for c, s in real.items()}
    main = {c: s for c, s in real.items() if c != "60"}
    out = restore(fine, main, {"60"})
    assert set(out) == {"60"}
    assert math.dist(out["60"][0][0][0], real["60"][0][0][0]) < 0.0001


def test_groups_join_transitively():
    g = Groups("abcd")
    g.join("ab")
    g.join("bc")
    assert g.find("a") == g.find("c") != g.find("d")


def test_official_check_reports_gap_and_wrong_winner():
    plan = {
        **{
            "name": "某縣",
            "seats": 1,
            "edges": [],
            "bridges": [],
            "labels": {"1": "一黨", "2": "二黨"},
        },
        "units": [{"d": 1}, {"d": 1}],
        "votes": {"ly_district": [{"1": 5}, {"2": 3}]},
    }
    assert len(check_official(plan, {1: "二黨"})) == 2
    assert check_official(plan | {"edges": [[0, 1]]}, {1: "一黨"}) == []


@pytest.mark.skipif(not FILES, reason="沒有產生網站資料")
def test_published_files_cover_every_village_once():
    assert sum(json.loads(p.read_text("utf-8"))["seats"] for p in FILES) == 73 - 9
    for path in FILES:
        c = json.loads(path.read_text("utf-8"))
        members = [v for u in c["units"] for v in u["v"]]
        assert sorted(members) == sorted(c["names"])
        everyone = json.loads(Path("apps/web/public/data/2024/villages.json").read_text("utf-8"))
        assert set(members) == set(everyone[path.stem])
        totals = json.loads(
            Path("apps/web/public/data/2024/results/ly_party.json").read_text("utf-8")
        )
        assert sum(sum(v.values()) for v in c["votes"]["ly_party"]) == totals[path.stem]["v"]
