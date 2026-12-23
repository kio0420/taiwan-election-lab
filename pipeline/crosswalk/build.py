"""建立相鄰兩次選舉之間的村里對應表，以及各年對到最新一次選舉的對應表。

輸出 data/published/crosswalk/：
  crosswalk.csv        相鄰兩次選舉（SPEC §4.2 的欄位，另加年份與名稱）
  crosswalk_latest.csv 各年直接對到最新一次選舉
  review.csv           對不出來、等人工決定的舊村里
"""

import csv
import re
from collections import defaultdict
from dataclasses import dataclass, field
from pathlib import Path

import polars as pl

from pipeline.crosswalk.flows import TOLERANCE, components, solve
from pipeline.elections import YEARS
from pipeline.names import canonical

CHANGES = Path("data/village_changes.csv")
TAINAN = Path("data/village_changes_tainan_2018.csv")
MANUAL = Path("data/crosswalk_manual.csv")
POPULATION = Path("data/interim/population.parquet")
OUT = Path("data/published/crosswalk")
LEVELS = ("low", "medium", "high")
# 近似程度由低到高；串接多年時取最近似的一種
METHODS = ("exact", "code_name", "rename", "merge", "split_electors", "split_pop", "manual")
NO_SHAPE_UNTIL = 2016  # 這年（含）以前的版本沒有同期界圖，信心不超過 medium（D005）
DROWNED = 0.01  # 舊里人口占整組不到這個比例時，拆分結果會被自然增減淹沒
JUMP, JUMP_PEOPLE = 0.05, 50  # 調整當月人口變動超過這兩個門檻，視為里界有動
DRIFT = 0.20  # 同名里在兩次選舉間增減達此比例，可能有沒查到的里界調整，信心降為 low
# 選舉當月的人口檔。2014 年沒有逐里人口檔，2014→2016 改比選舉人數
ELECTION_MONTH = {2016: 201701, 2018: 201811, 2020: 202001, 2022: 202211, 2024: 202401}


@dataclass(frozen=True)
class Village:
    id: str
    code: str
    name: str
    town: str


@dataclass(frozen=True)
class Link:
    old: Village
    new: Village
    weight: float
    method: str
    confidence: str
    source: str


@dataclass
class Review:
    old: Village
    reason: str
    evidence: str
    options: list[Village] = field(default_factory=list)


@dataclass(frozen=True)
class Change:
    date: str
    town: str
    old: str
    new: str
    part: str
    official: bool
    source: str


def cap(level: str, limit: str) -> str:
    return min(level, limit, key=LEVELS.index)


def load_villages(year: int) -> dict[str, Village]:
    root = YEARS[year].interim
    areas = dict(pl.read_parquet(root / "areas.parquet").select("code", "name").iter_rows())
    frame = pl.read_parquet(root / "villages.parquet")
    return {
        code: Village(vid, code, name, areas[town[:5]] + areas[town])
        for vid, code, name, town in frame.select(
            "village_version_id", "code", "name", "town_code"
        ).iter_rows()
    }


def load_changes() -> list[Change]:
    out = []
    with CHANGES.open(encoding="utf-8") as f:
        for r in csv.DictReader(f):
            out.append(
                Change(
                    r["date"],
                    r["county"] + r["town"],
                    r["from"],
                    r["to"],
                    r["part"],
                    r["source_type"] == "official",
                    r["source"],
                )
            )
    with TAINAN.open(encoding="utf-8") as f:
        for r in csv.DictReader(f):
            source = f"臺南市政府民政局 {r['source']}"
            out.append(
                Change(r["date"], "臺南市" + r["town"], r["from"], r["to"], r["part"], True, source)
            )
    return out


class Population:
    def __init__(self) -> None:
        frame = pl.read_parquet(POPULATION)
        self.months = sorted(frame["month"].unique())
        self.data: dict[int, dict[str, dict[str, int]]] = {}
        for month, town, village, people in frame.select(
            "month", "town", "village", "people"
        ).iter_rows():
            town = re.sub("(三民|鳳山)[一二]$", r"\1區", town)
            towns = self.data.setdefault(month, defaultdict(dict))
            towns[town][canonical(village)] = people

    def around(self, date: str, town: str) -> tuple[int, int]:
        """實施前一月與當月。"""
        year, month = int(date[:4]), int(date[5:7])
        after = year * 100 + month
        before = after - 1 if month > 1 else (year - 1) * 100 + 12
        if before not in self.data or after not in self.data:
            raise ValueError(f"{town} {date}：缺 {before} 或 {after} 的人口檔")
        return before, after


def electors(year: int, kind: str) -> dict[str, int]:
    """各村里的選舉人數；只算單獨服務一個村里的投票所。"""
    root = YEARS[year].interim
    prefix = f"{year}-{kind}"
    single = pl.read_parquet(root / "station_villages.parquet").filter(
        (pl.col("method") == "single") & pl.col("contest_id").str.starts_with(prefix)
    )
    frame = single.join(
        pl.read_parquet(root / "station_turnout.parquet"), on=["station_id", "contest_id"]
    )
    total = frame.group_by("village_version_id").agg(pl.col("eligible").sum())
    return dict(total.iter_rows())


def sizes(a: int, b: int, pop: Population) -> tuple[str, dict[str, int], dict[str, int]]:
    """兩次選舉時各村里的規模，用來察覺沒查到公告的里界調整。"""
    if a not in ELECTION_MONTH:
        return "選舉人數", electors(a, "mayor"), electors(b, "president")
    out = []
    for year in (a, b):
        people = pop.data[ELECTION_MONTH[year]]
        out.append({v.id: people[v.town][canonical(v.name)] for v in load_villages(year).values()})
    return "人口", *out


@dataclass
class TownChange:
    """一個鄉鎮市區的一次調整。里名都已轉成比對用寫法。"""

    town: str
    date: str
    before: dict[str, int]
    after: dict[str, int]
    edges: set[tuple[str, str]] = field(default_factory=set)
    whole: set[tuple[str, str]] = field(default_factory=set)
    swaps: set[tuple[str, str]] = field(default_factory=set)
    unknown: set[str] = field(default_factory=set)
    sources: dict[str, set[str]] = field(default_factory=lambda: defaultdict(set))
    official: dict[str, bool] = field(default_factory=lambda: defaultdict(lambda: True))


def jumped(before: int, after: int) -> bool:
    return abs(after - before) > max(JUMP_PEOPLE, JUMP * before)


def town_change(town: str, items: list[Change], pop: Population) -> TownChange:
    # 同一區分兩梯次調整時（臺南市 107 年 1 月與 4 月），取第一次之前到最後一次之後
    dates = sorted({c.date for c in items})
    date = "、".join(dates)
    m0, m1 = pop.around(dates[0], town)[0], pop.around(dates[-1], town)[1]
    t = TownChange(town, date, pop.data[m0][town], pop.data[m1][town])
    untouched = set()
    for c in items:
        old, new = canonical(c.old), canonical(c.new)
        t.sources[old].add(c.source)
        t.official[old] &= c.official
        if c.part == "none":
            untouched.add(old)
        elif c.part == "boundary":
            t.unknown.add(old)
        elif c.part == "adjust":
            # 對方若是已裁撤的舊里，等於它有一部分併入；若仍存在，就是兩個新里互調里界
            if old in t.after:
                t.swaps.add((min(old, new), max(old, new)))
                for name in (old, new):
                    t.sources[name].add(c.source)
            else:
                t.edges.add((old, new))
        else:
            t.edges.add((old, new))
            if c.part == "whole":
                t.whole.add((old, new))
    for old in t.before.keys() & t.after.keys():
        listed = any(e[0] == old for e in t.edges)
        if not listed:
            t.edges.add((old, old))
            t.whole.add((old, old))
    # 臺南市的一覽表逐里列出，沒寫調整的就是沒調整；其他來源不保證完整。
    complete = town.startswith("臺南市")
    # 公告沒提到、人口卻在調整當月突變的里，也當作里界有動
    linked = {x for e in t.edges if e[0] != e[1] for x in e} | {x for s in t.swaps for x in s}
    for name in t.before.keys() & t.after.keys():
        if name in linked or name in untouched or complete:
            continue
        if jumped(t.before[name], t.after[name]):
            t.unknown.add(name)
    missing = t.before.keys() - {e[0] for e in t.edges}
    unexplained = t.after.keys() - {e[1] for e in t.edges}
    if missing or unexplained:
        raise ValueError(f"{town} {date} 有里沒有對應：{missing or ''} → {unexplained or ''}")
    for old, new in t.edges:
        if old not in t.before or new not in t.after:
            raise ValueError(f"{town} {date} 人口檔找不到 {old} → {new}")
    return t


@dataclass
class Share:
    weights: dict[str, float]
    method: str
    confidence: str
    note: str


def resolve(t: TownChange) -> tuple[dict[str, Share], dict[str, str]]:
    """回傳（舊里: 分配結果）與（舊里: 需要人工的原因）。"""
    shares: dict[str, Share] = {}
    review: dict[str, str] = {}
    for group in components(t.edges, t.swaps):
        olds, news = group.olds, group.news
        edges = {e for e in t.edges if e[0] in olds}
        swaps = {s for s in t.swaps if s[0] in news}
        before = {o: t.before[o] for o in olds}
        after = {n: t.after[n] for n in news}
        total = sum(before.values())
        group.before, group.after = total, sum(after.values())
        moved = {n for n in (olds | news) & t.unknown if jumped(t.before[n], t.after[n])}
        balanced = abs(group.after - total) <= max(TOLERANCE * total, JUMP_PEOPLE)
        targets: dict[str, list[str]] = defaultdict(list)
        for old, new in sorted(edges):
            targets[old].append(new)
        flows = solve(edges, swaps, before, after) if balanced and not moved else {}
        flow = f"{t.date} 前後人口 {total:,}→{group.after:,}"
        disturbed: dict[str, tuple[str, str, float]] = {}  # 新里: (讓出, 接收, 淨人數)
        for a, b in swaps:
            net = flows.get((a, b))
            for name in (a, b):
                if net is None:
                    disturbed[name] = (a, b, float("nan"))
                elif abs(net) >= max(JUMP_PEOPLE, 0.02 * min(after[a], after[b])):
                    giver, taker = (a, b) if net > 0 else (b, a)
                    disturbed[giver] = (giver, taker, abs(net))
        for old in olds:
            news_of = targets[old]
            whole = len(news_of) == 1
            swap_here = [n for n in news_of if any(n in s for s in swaps)]
            hit = [disturbed[n] for n in news_of if n in disturbed]
            if whole and old in t.unknown and jumped(t.before[old], t.after.get(old, 0)):
                review[old] = (
                    f"里界有調整，但找不到劃入或劃出哪一里的公告；人口 "
                    f"{t.before[old]:,}→{t.after.get(old, 0):,}"
                )
                continue
            if whole and not hit:
                new = news_of[0]
                sole = sum(e[1] == new for e in edges) == 1
                level = "high" if t.official[old] else "medium"
                method = "code_name" if old == new and sole else "merge"
                if sole and old != new:
                    method = "rename"
                note = flow
                if method == "code_name":
                    level = "medium"
                if old in t.unknown or swap_here:
                    level = "low"
                    note = f"公告有里界調整，但 {flow}，看不出明顯移動，仍視為同一里"
                shares[old] = Share({new: 1.0}, method, level, note)
                continue
            if not balanced:
                review[old] = f"調整前後人口對不上：{flow}，公告以外可能還有里界調整"
                continue
            if moved:
                review[old] = f"{'、'.join(sorted(moved))}里界也有調整但方向不明，無法推算流向"
                continue
            if before[old] < DROWNED * total:
                review[old] = (
                    f"只有 {before[old]:,} 人，比相關各里一個月的自然增減還小，無法推算；{flow}"
                )
                continue
            people = {n: flows[(old, n)] for n in news_of}
            if any(v is None for v in people.values()):
                review[old] = f"新舊里互相交錯，人口只能知道總數，算不出各自的流向；{flow}"
                continue
            noise = max(JUMP_PEOPLE, TOLERANCE * before[old])
            if any(v < -noise for v in people.values()):
                review[old] = f"依公告關係推算會出現負的人數；{flow}"
                continue
            amounts = {n: max(v, 0.0) for n, v in people.items()}
            level = "medium" if t.official[old] or len(news_of) == 2 else "low"
            note = f"依 {flow} 推算"
            if hit:
                giver, taker, net = hit[0]
                feeders = {e[0] for e in edges if e[1] == giver}
                if len(hit) > 1 or net != net or feeders != {old} or not whole:
                    review[old] = f"與鄰里互調里界，公告沒寫方向與人數，無法推算；{flow}"
                    continue
                amounts = {giver: before[old] - net, taker: net}
                level, note = "low", f"公告寫互調里界；依 {flow} 推算淨移動 {net:.0f} 人"
            elif swap_here:
                level = "low"
            if min(amounts.values()) < JUMP_PEOPLE:
                level = "low"  # 有一份只有幾十人，與自然增減分不開
            whole_sum = sum(amounts.values())
            weights = {n: v / whole_sum for n, v in amounts.items() if v > 0}
            shares[old] = Share(weights, "split_pop", level, note)
    return shares, review


def load_manual() -> dict[tuple[int, str], list[dict[str, str]]]:
    out: dict[tuple[int, str], list[dict[str, str]]] = defaultdict(list)
    if MANUAL.exists():
        with MANUAL.open(encoding="utf-8-sig") as f:
            for r in csv.DictReader(f):
                out[(int(r["from_year"]), r["from_code"])].append(r)
    return out


def manual_links(old: Village, rows: list[dict[str, str]], new: dict[str, Village]) -> list[Link]:
    """人工決定。權重不等於 1、代碼不存在、沒寫依據都直接報錯，不自動修正。"""
    where = f"人工決定 {old.town}{old.name}"
    links = []
    for r in rows:
        if r["from_name"] != old.name:
            raise ValueError(f"{where}：from_name 寫成 {r['from_name']}")
        if r["to_code"] not in new or new[r["to_code"]].name != r["to_name"]:
            raise ValueError(f"{where}：找不到新村里 {r['to_code']} {r['to_name']}")
        if not r["source"].strip():
            raise ValueError(f"{where}：沒有填依據")
        if r["confidence"] not in LEVELS:
            raise ValueError(f"{where}：信心要填 {'、'.join(LEVELS)}")
        weight = float(r["weight"])
        if not 0 < weight <= 1:
            raise ValueError(f"{where}：權重 {weight} 不在 0 到 1 之間")
        links.append(
            Link(old, new[r["to_code"]], weight, "manual", r["confidence"], r["source"].strip())
        )
    if len({k.new.code for k in links}) != len(links):
        raise ValueError(f"{where}：同一個新村里填了兩次")
    if abs(sum(k.weight for k in links) - 1) > 1e-9:
        raise ValueError(f"{where}：權重合計不是 1")
    return links


def same_name(old: Village, new: Village, unit: str, n0: int | None, n1: int | None) -> Link:
    """同一區的同名村里，沒有查到任何調整公告。"""
    change = n1 / n0 - 1 if n0 and n1 else None
    if old.code == new.code:
        method, text = "code_name", "代碼與名稱相同；沒有同期界圖，未檢查界線"
    else:
        method, text = "rename", f"名稱相同，代碼由 {old.code} 改為 {new.code}"
    level = "medium"
    if change is None:
        text += f"；沒有可比較的{unit}"
        level = "medium" if method == "code_name" else "low"
    elif abs(change) >= DRIFT:
        text += f"；{unit} {n0:,}→{n1:,}（{change:+.0%}），可能有未查到的里界調整"
        level = "low"
    elif method == "rename":
        text += f"；{unit} {n0:,}→{n1:,} 相符"
    return Link(old, new, 1.0, method, level, text)


def step(
    a: int,
    b: int,
    changes: list[Change],
    pop: Population,
    manual: dict[tuple[int, str], list[dict[str, str]]],
) -> tuple[list[Link], list[Review]]:
    olds, news = load_villages(a), load_villages(b)
    by_name: dict[tuple[str, str], Village] = {}
    for v in news.values():
        key = (v.town, canonical(v.name))
        if key in by_name:
            raise ValueError(f"{b} 年同一區有兩個{v.name}")
        by_name[key] = v
    # 鄉鎮升格為市時，區名不同但代碼相同
    town_now = {v.code[:-3]: v.town for v in news.values()}
    limit = "medium" if a <= NO_SHAPE_UNTIL else "high"

    span = [c for c in changes if YEARS[a].date < c.date <= YEARS[b].date]
    by_town: dict[str, list[Change]] = defaultdict(list)
    renamed: dict[tuple[str, str], Change] = {}
    for c in span:
        if c.part == "rename":
            renamed[(c.town, canonical(c.old))] = c
        else:
            by_town[c.town].append(c)
    resolved = {town: resolve(town_change(town, items, pop)) for town, items in by_town.items()}

    unit, size_old, size_new = sizes(a, b, pop)
    links: list[Link] = []
    reviews: list[Review] = []
    used = set()
    for old in olds.values():
        town, name = town_now[old.code[:-3]], canonical(old.name)
        shares, review = resolved.get(town, ({}, {}))
        if name in review:
            sources = sorted({c.source for c in by_town[town] if canonical(c.old) == name})
            names = {canonical(c.new) for c in by_town[town] if canonical(c.old) == name}
            options = [by_name[(town, n)] for n in sorted(names | {name}) if (town, n) in by_name]
            if (a, old.code) in manual:
                used.add((a, old.code))
                links += manual_links(old, manual[(a, old.code)], news)
            else:
                reviews.append(Review(old, review[name], "；".join(sources), options))
        elif name in shares:
            s = shares[name]
            sources = sorted({c.source for c in by_town[town] if canonical(c.old) == name})
            text = "；".join([s.note, *sources])
            for new, weight in s.weights.items():
                target = by_name[(town, new)]
                links.append(Link(old, target, weight, s.method, cap(s.confidence, limit), text))
        elif c := renamed.get((town, name)):
            level = cap("high" if c.official else "medium", limit)
            links.append(
                Link(old, by_name[(town, canonical(c.new))], 1.0, "rename", level, c.source)
            )
        elif same := by_name.get((town, name)):
            links.append(same_name(old, same, unit, size_old.get(old.id), size_new.get(same.id)))
        else:
            reviews.append(Review(old, "下一次選舉沒有同名村里，也找不到公告", ""))
    if extra := {k for k in manual if k[0] == a} - used:
        raise ValueError(f"人工決定的村里不在待審清單：{sorted(extra)}")
    return links, reviews


def compose(chain: list[list[Link]]) -> tuple[list[Link], set[str]]:
    """把相鄰年份的對應表接起來。途中遇到待審村里的舊村里整個不換算，列入第二個回傳值。"""
    current = {k.old.id: [] for k in chain[0]}
    for k in chain[0]:
        current[k.old.id].append(k)
    for links in chain[1:]:
        index = defaultdict(list)
        for k in links:
            index[k.old.id].append(k)
        following: dict[str, list[Link]] = {}
        for start, parts in current.items():
            merged: dict[str, Link] = {}
            for p in parts:
                if p.new.id not in index:
                    break
                for n in index[p.new.id]:
                    weight = p.weight * n.weight
                    before = merged.get(n.new.id)
                    pair = [p, n, *([before] if before else [])]
                    method = max((x.method for x in pair), key=METHODS.index)
                    level = min((x.confidence for x in pair), key=LEVELS.index)
                    notes = [x.source for x in pair if x.method != "code_name"]
                    text = "；".join(dict.fromkeys(notes)) or p.source
                    total = weight + (before.weight if before else 0)
                    merged[n.new.id] = Link(p.old, n.new, total, method, level, text)
            else:
                following[start] = list(merged.values())
        current = following
    lost = {k.old.id for k in chain[0]} - current.keys()
    return [k for parts in current.values() for k in parts], lost


def write(path: Path, header: list[str], rows: list[list]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8", newline="") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(header)
        w.writerows(rows)


HEADER = [
    *("from_id", "to_id", "weight", "method", "confidence", "source"),
    *("from_year", "to_year", "from_name", "to_name"),
]


def link_rows(a: int, b: int, links: list[Link]) -> list[list]:
    return [
        [
            *(k.old.id, k.new.id, repr(k.weight), k.method, k.confidence, k.source),
            *(a, b, k.old.town + k.old.name, k.new.town + k.new.name),
        ]
        for k in sorted(links, key=lambda k: (k.old.code, k.new.code))
    ]


def build() -> tuple[dict[tuple[int, int], tuple[list[Link], list[Review]]], dict[int, tuple]]:
    changes, pop, manual = load_changes(), Population(), load_manual()
    years = sorted(YEARS)
    steps = {
        (a, b): step(a, b, changes, pop, manual) for a, b in zip(years, years[1:], strict=False)
    }
    latest = {}
    for i, a in enumerate(years[:-1]):
        chain = [steps[pair][0] for pair in zip(years[i:], years[i + 1 :], strict=False)]
        links, lost = compose(chain)
        lost |= {r.old.id for r in steps[(a, years[i + 1])][1]}
        latest[a] = (links, lost)
    return steps, latest


def main() -> None:
    steps, latest = build()
    last = max(YEARS)
    write(
        OUT / "crosswalk.csv",
        HEADER,
        [r for (a, b), (links, _) in steps.items() for r in link_rows(a, b, links)],
    )
    write(
        OUT / "crosswalk_latest.csv",
        HEADER,
        [r for a, (links, _) in latest.items() for r in link_rows(a, last, links)],
    )
    write(
        OUT / "review.csv",
        ["from_id", "from_year", "to_year", "from_name", "reason", "candidates", "source"],
        [
            [
                *(r.old.id, a, b, r.old.town + r.old.name, r.reason),
                *("、".join(v.name for v in r.options), r.evidence),
            ]
            for (a, b), (_, reviews) in steps.items()
            for r in sorted(reviews, key=lambda r: r.old.code)
        ],
    )
    for (a, b), (links, reviews) in steps.items():
        count: dict[tuple[str, str], set[str]] = defaultdict(set)
        for k in links:
            count[(k.method, k.confidence)].add(k.old.id)
        text = "，".join(f"{m}/{c} {len(ids)}" for (m, c), ids in sorted(count.items()))
        print(f"{a}→{b}：{text}；待人工審查 {len(reviews)}")
    for a, (links, lost) in latest.items():
        print(f"{a}→{last}：可換算 {len({k.old.id for k in links})}，無法換算 {len(lost)}")


if __name__ == "__main__":
    main()
