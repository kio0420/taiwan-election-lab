"""2014 年以前的村里對應（SPEC §4.2 的例外）。沒有逐里人口，只能用選舉人數。

依據 data/village_changes_before_2014.csv，part 欄：
  whole 整里併入；split 一里分成數里；mixed 數里合併重分，不知道各自流向；
  some  該鄉鎮市區有調整，但沒查到是哪些里；all 該區幾乎全面重編
opened 欄為 no：來源網頁打不開，內容只在搜尋摘要看到，信心一律 low。
"""

import csv
from collections import defaultdict
from dataclasses import dataclass, field
from pathlib import Path

import polars as pl

from pipeline.crosswalk.model import DRIFT, JUMP_PEOPLE, Link, Review, Village, same_name
from pipeline.elections import YEARS
from pipeline.names import canonical

CHANGES = Path("data/village_changes_before_2014.csv")
UNOPENED = "來源網頁打不開，只看到搜尋摘要"
REDRAWN = "全區里界重編"
CHANGED = 0.10  # 有調整的區，選舉人數變動超過這個比例的里視為受影響


def base_name(name: str) -> str:
    """去掉村、里：鄉升格為市或區時，村會改成里。"""
    return canonical(name)[:-1]


def electors(year: int) -> dict[str, int]:
    """各村里的選舉人數。只要有一部分在跨村里投票所，就不完整，不列入。"""
    root = YEARS[year].interim
    kind = "mayor" if "mayor" in YEARS[year].folders else "president"
    prefix = pl.col("contest_id").str.starts_with(f"{year}-{kind}")
    links = pl.read_parquet(root / "station_villages.parquet").filter(prefix)
    shared = set(links.filter(pl.col("method") != "single")["village_version_id"])
    frame = links.join(
        pl.read_parquet(root / "station_turnout.parquet"), on=["station_id", "contest_id"]
    )
    total = frame.group_by("village_version_id").agg(pl.col("eligible").sum())
    return {v: n for v, n in total.iter_rows() if v not in shared}


@dataclass
class TownRows:
    parts: dict[str, set[tuple[str, str]]] = field(default_factory=lambda: defaultdict(set))
    sources: dict[str, set[str]] = field(default_factory=lambda: defaultdict(set))
    dates: set[str] = field(default_factory=set)
    unopened: set[str] = field(default_factory=set)  # 依據沒能開啟原文的舊里

    def targets(self, part: str, old: str) -> list[str]:
        return sorted(n for o, n in self.parts[part] if o == old)


def load(a: int, b: int, towns: dict[str, str]) -> dict[str, TownRows]:
    """兩次選舉之間的調整。towns 是 {鄉鎮名: 代碼}，用後一次選舉的名稱。"""
    out: dict[str, TownRows] = defaultdict(TownRows)
    with CHANGES.open(encoding="utf-8") as f:
        for r in csv.DictReader(f):
            town = r["county"] + r["town"]
            if r["date"] > YEARS[b].date:
                continue
            code = towns.get(town)
            if code and r["date"] <= YEARS[a].date_of(code):
                continue
            if not code:
                if r["date"] > YEARS[a].date:
                    raise ValueError(f"找不到鄉鎮市區：{town}")
                continue
            rows = out[town]
            old, new = base_name(r["from"]), base_name(r["to"])
            rows.parts[r["part"]].add((old, new))
            rows.sources[old].add(r["source"])
            rows.dates.add(r["date"])
            if r["opened"] != "yes":
                rows.unopened.add(old)
    return out


def step(
    a: int, b: int, olds: dict[str, Village], news: dict[str, Village]
) -> tuple[list[Link], list[Review]]:
    size_old, size_new = electors(a), electors(b)
    town_now = {v.code[:8]: v.town for v in news.values()}
    rows_of = load(a, b, {t: c for c, t in town_now.items()})
    before: dict[str, dict[str, Village]] = defaultdict(dict)
    after: dict[str, dict[str, Village]] = defaultdict(dict)
    for v in olds.values():
        before[town_now[v.code[:8]]][base_name(v.name)] = v
    for v in news.values():
        after[v.town][base_name(v.name)] = v
    links: list[Link] = []
    reviews: list[Review] = []
    for town, here in before.items():
        found = town_step(
            town, here, after[town], rows_of.get(town, TownRows()), size_old, size_new
        )
        links += found[0]
        reviews += found[1]
    return links, reviews


def town_step(
    town: str,
    olds: dict[str, Village],
    news: dict[str, Village],
    rows: TownRows,
    size_old: dict[str, int],
    size_new: dict[str, int],
) -> tuple[list[Link], list[Review]]:
    links: list[Link] = []
    reviews: list[Review] = []
    known = {p for part in ("whole", "split", "mixed") for p in rows.parts[part]}
    for old, new in known:
        if old not in olds or new not in news:
            raise ValueError(f"{town} 的調整紀錄對不到村里：{old} → {new}")
    vague = "all" if rows.parts["all"] else "some" if rows.parts["some"] else ""
    fresh = news.keys() - olds.keys() - {n for _, n in known}
    gone = olds.keys() - news.keys() - {o for o, _ in known}
    if (fresh or gone) and not vague:
        raise ValueError(f"{town} 有村里增減但沒有調整紀錄：{sorted(gone)} → {sorted(fresh)}")
    date = "、".join(sorted(rows.dates))

    def sizes(name: str) -> tuple[int | None, int | None]:
        n0 = size_old.get(olds[name].id) if name in olds else None
        return n0, size_new.get(news[name].id) if name in news else None

    def moved(name: str) -> bool:
        n0, n1 = sizes(name)
        return bool(n0 and n1 and abs(n1 - n0) > max(JUMP_PEOPLE, CHANGED * n0))

    affected = {n for n in olds.keys() & news.keys() if moved(n) and n not in {o for o, _ in known}}
    for name, old in olds.items():
        sources = "；".join(sorted(rows.sources[name] or rows.sources[""]))
        if into := rows.targets("mixed", name):
            why = f"{date} 與鄰里合併重分，沒有各里流向的人數"
            reviews.append(Review(old, why, sources, [news[n] for n in into]))
        elif into := rows.targets("split", name):
            links += split(old, [news[n] for n in into], rows, size_old, size_new, date, sources)
        elif into := rows.targets("whole", name):
            new = news[into[0]]
            feeders = [olds[o] for o, n in rows.parts["whole"] if n == into[0]]
            total = [size_old.get(v.id) for v in feeders]
            n1 = size_new.get(new.id)
            known_size = all(total) and n1
            drift = abs(n1 / sum(total) - 1) if known_size else 0.0
            note = (
                f"{date} 合併；選舉人數合計 {sum(total):,}→{n1:,}" if known_size else f"{date} 合併"
            )
            level = "medium" if known_size and drift < DRIFT else "low"
            if name in rows.unopened:
                level, note = "low", f"{note}；{UNOPENED}"
            links.append(Link(old, new, 1.0, "merge", level, f"{note}；{sources}"))
        elif vague == "all":
            why = f"{date} {REDRAWN}，只查到里名增減，沒有各里流向"
            reviews.append(Review(old, why, sources, [news[name]] if name in news else []))
        elif name not in news:
            why = f"{date} 裁併，沒查到併入哪一里"
            options = [news[n] for n in sorted(fresh | affected)]
            reviews.append(Review(old, why, sources, options))
        elif vague and name in affected:
            n0, n1 = sizes(name)
            why = f"{date} 該區有里界調整，這一里選舉人數 {n0:,}→{n1:,}，沒查到調整內容"
            reviews.append(Review(old, why, sources, [news[name]]))
        else:
            link = same_name(old, news[name], "選舉人數", *sizes(name))
            if vague:
                text = f"{link.source}；{date} 該區有里界調整，這一里的選舉人數變動不大，視為同一里"
                link = Link(old, link.new, 1.0, link.method, "low", text)
            links.append(link)
    return links, reviews


def split(
    old: Village,
    into: list[Village],
    rows: TownRows,
    size_old: dict[str, int],
    size_new: dict[str, int],
    date: str,
    sources: str,
) -> list[Link]:
    """一里分成數里：依下一次選舉各新里的選舉人數加權。"""
    for new in into:
        feeders = {o for p in ("whole", "split") for o, n in rows.parts[p]
                   if n == base_name(new.name)}  # fmt: skip
        if len(feeders) != 1:
            raise ValueError(f"{old.town}{old.name}：{new.name} 還有其他來源，不能依人數拆分")
    counts = {v.id: size_new[v.id] for v in into}
    total, was = sum(counts.values()), size_old.get(old.id)
    level = "medium" if was and abs(total / was - 1) < DRIFT else "low"
    unopened = f"；{UNOPENED}" if base_name(old.name) in rows.unopened else ""
    if unopened:
        level = "low"
    parts = "、".join(f"{v.name} {counts[v.id]:,}" for v in into)
    note = f"{date} 分里；依分里後選舉人數加權（原 {was or 0:,}；{parts}）{unopened}；{sources}"
    return [Link(old, v, counts[v.id] / total, "split_electors", level, note) for v in into]
