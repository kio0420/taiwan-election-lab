"""由調整前後的里人口，推算舊里分到各新里的人數。

只解「有公告關係」的里。每個舊里的人口等於流出合計，每個新里的人口等於流入合計，
得到一組線性方程式；方程式能唯一決定的才採用，其餘回傳 None，留給人工審查。
"""

from collections import defaultdict
from dataclasses import dataclass, field

TOLERANCE = 0.03  # 調整前後總人口可容許的差距（一個月的自然增減）


@dataclass
class Component:
    olds: set[str] = field(default_factory=set)
    news: set[str] = field(default_factory=set)
    unknown: bool = False
    """公告說里界有動，但沒說跟哪一里交換。"""
    before: int = 0
    after: int = 0

    @property
    def drift(self) -> float:
        return self.after / self.before - 1 if self.before else 0.0


def components(edges: set[tuple[str, str]], swaps: set[tuple[str, str]]) -> list[Component]:
    """edges 是（舊里, 新里）；swaps 是互調里界的兩個新里。"""
    parent: dict[tuple[str, str], tuple[str, str]] = {}

    def root(x: tuple[str, str]) -> tuple[str, str]:
        parent.setdefault(x, x)
        while parent[x] != x:
            x = parent[x]
        return x

    for old, new in edges:
        parent[root(("old", old))] = root(("new", new))
    for a, b in swaps:
        parent[root(("new", a))] = root(("new", b))
    groups: dict[tuple[str, str], Component] = defaultdict(Component)
    for node in list(parent):
        group = groups[root(node)]
        (group.olds if node[0] == "old" else group.news).add(node[1])
    return list(groups.values())


def reduce_rows(rows: list[list[float]], width: int) -> list[tuple[int, list[float]]]:
    """高斯消去成簡化列階梯形；回傳（主元欄, 列）。"""
    rows = [r[:] for r in rows]
    done: list[tuple[int, list[float]]] = []
    for col in range(width):
        pick = max(rows, key=lambda r: abs(r[col]), default=None)
        if pick is None or abs(pick[col]) < 1e-9:
            continue
        rows.remove(pick)
        pick = [v / pick[col] for v in pick]

        def clear(r: list[float], pick: list[float] = pick, col: int = col) -> list[float]:
            return [v - r[col] * p for v, p in zip(r, pick, strict=True)]

        rows = [clear(r) for r in rows]
        done = [(c, clear(r)) for c, r in done] + [(col, pick)]
    return done


def solve(
    edges: set[tuple[str, str]],
    swaps: set[tuple[str, str]],
    before: dict[str, int],
    after: dict[str, int],
) -> dict[tuple[str, str], float | None]:
    """解一個連通的群組。鍵是 edges（舊里→新里人數）與 swaps（a→b 的淨移動，可為負）。

    調整後人口先等比縮放，讓總數與調整前相同。無法唯一決定的值是 None。
    """
    names = sorted(edges) + sorted(swaps)
    width = len(names)
    scale = sum(before.values()) / sum(after.values())
    rows = []
    for old, people in before.items():
        row = [float(i < len(edges) and pair[0] == old) for i, pair in enumerate(names)]
        rows.append([*row, float(people)])
    for new, people in after.items():
        row = []
        for i, (a, b) in enumerate(names):
            if i < len(edges):
                row.append(float(b == new))
            else:
                row.append(float(b == new) - float(a == new))
        rows.append([*row, people * scale])
    out: dict[tuple[str, str], float | None] = dict.fromkeys(names)
    for col, row in reduce_rows(rows, width):
        if all(abs(v) < 1e-9 for i, v in enumerate(row[:width]) if i != col):
            out[names[col]] = row[width]
    return out
