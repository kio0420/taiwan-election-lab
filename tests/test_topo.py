from pipeline.publish.topo import decode_arcs, largest_part_centroid, polygons


def test_shared_arc_is_reversed():
    topo = {
        "transform": {"scale": [1, 1], "translate": [100, 20]},
        # 兩個相鄰方格共用 arc 0（x=101 的邊）
        "arcs": [
            [[1, 0], [0, 1]],
            [[1, 1], [-1, 0], [0, -1], [1, 0]],
            [[1, 0], [1, 0], [0, 1], [-1, 0]],
        ],
    }
    arcs = decode_arcs(topo)
    left = polygons(arcs, {"type": "Polygon", "arcs": [[0, 1]]})[0][0]
    right = polygons(arcs, {"type": "Polygon", "arcs": [[2, -1]]})[0][0]
    assert left[0] == left[-1] == (101, 20)
    assert right[0] == right[-1] == (101, 20)
    assert largest_part_centroid([[left]]) == (100.5, 20.5)
    assert largest_part_centroid([[right]]) == (101.5, 20.5)
