"""村里檔案頁的資料：各年結果換算到基準年（2024）的村里（apps/web/public/data/profile/）。

讀已核對過的網站結果檔與對應表。輸出：
  profile/{鄉鎮代碼}.json 每個村里的歷年結果、上層地區合計、界線變動紀錄
  profile/links.json      舊村里 → 檔案頁（代碼或範圍有變的才列）
"""

import csv
import json
from collections import defaultdict
from dataclasses import dataclass, field
from pathlib import Path

from pipeline.crosswalk.build import OUT as CROSSWALK
from pipeline.elections import BASE, KINDS, YEARS
from pipeline.publish.files import dump

LEVELS = ("low", "medium", "high")
# 原住民選舉大多與其他村里合併計票，單獨處理（SPEC §4.3），不放進檔案頁
CONTESTS = [
    k
    for k in KINDS
    if not k.startswith(("rep_", "village_")) and not k.endswith(("_lowland", "_highland"))
]


@dataclass
class Tally:
    """人數可以是小數：拆分後的估計值。"""

    counts: list[float] = field(default_factory=lambda: [0.0] * 4)
    votes: dict[int, float] = field(default_factory=lambda: defaultdict(float))

    def add(self, other: "Tally", weight: float = 1.0) -> None:
        for i, n in enumerate(other.counts):
            self.counts[i] += n * weight
        for party, n in other.votes.items():
            self.votes[party] += n * weight

    def dump(self) -> list:
        votes = {p: tidy(n) for p, n in sorted(self.votes.items()) if n}
        return [*map(tidy, self.counts), votes]


def tidy(n: float) -> float | int:
    n = round(n, 2)
    return int(n) if n == int(n) else n


def rows_of(name: str) -> list[dict[str, str]]:
    path = CROSSWALK / name
    if not path.exists():
        raise FileNotFoundError(f"找不到 {path}，請先執行 pipeline.crosswalk.build")
    with path.open(encoding="utf-8") as f:
        return list(csv.DictReader(f))


def party_tally(row: dict, parties: list[int]) -> Tally:
    out = Tally([float(row[k]) for k in "ecvi"])
    for index, n in row["r"].items():
        out.votes[parties[int(index)]] += n
    return out


def load_year(web: Path, year: int, whole: dict[str, str]) -> tuple[dict, dict, dict, set]:
    """回傳（上層地區, 村里, 政黨名稱, 無法拆分的合併投票所涉及的（選舉, 村里））。

    whole：整里只對到一個最新村里的舊村里。合併投票所服務的村里後來全部併入同一個里時，
    選票歸屬是確定的，不必拆分，直接記在其中一個舊里名下。
    """
    meta = json.loads((web / f"{year}/meta.json").read_text("utf-8"))
    areas: dict[str, dict[str, Tally]] = {}
    villages: dict[str, dict[str, Tally]] = defaultdict(lambda: defaultdict(Tally))
    merged = set()
    for contest in meta["contests"]:
        kind = contest["id"]
        if kind not in CONTESTS:
            continue
        parties = [o["party"] for o in contest["options"]]
        totals = json.loads((web / f"{year}/results/{kind}.json").read_text("utf-8"))
        areas[kind] = {code: party_tally(t, parties) for code, t in totals.items()}
        for path in (web / f"{year}/results/{kind}").glob("*.json"):
            for s in json.loads(path.read_text("utf-8")):
                targets = {whole.get(v) for v in s["g"]}
                if s["m"] and (len(targets) > 1 or None in targets):
                    merged |= {(kind, v) for v in s["g"]}
                else:
                    villages[kind][s["g"][0]].add(party_tally(s, parties))
    return areas, villages, meta["parties"], merged


def potential(pairs: list[dict], review: list[dict], codes: dict[int, dict]) -> dict[int, dict]:
    """各年舊村里可能流入哪些最新村里；待審的用候選里，寧可多列。"""
    step: dict[int, dict[str, set[str]]] = defaultdict(lambda: defaultdict(set))
    for r in pairs:
        step[int(r["from_year"])][r["from_id"][:11]].add(r["to_id"][:11])
    for r in review:
        a, b, code = int(r["from_year"]), int(r["to_year"]), r["from_id"][:11]
        for name in filter(None, r["candidates"].split("、")):
            step[a][code] |= {c for c, n in codes[b].items() if n == name and c[:8] == code[:8]}
    years = sorted(codes)
    out: dict[int, dict[str, set[str]]] = {}
    ahead = {c: {c} for c in codes[years[-1]]}
    for year in reversed(years[:-1]):
        ahead = {c: {z for n in step[year][c] for z in ahead[n]} for c in codes[year]}
        out[year] = ahead
    return out


def history(pairs: list[dict], review: list[dict], names: dict[int, dict]) -> dict[str, list]:
    """最新村里的變動紀錄：沿對應表往回走，只列同一里、沒有疑點以外的情形。"""
    into: dict[tuple[int, str], list[dict]] = defaultdict(list)
    for r in pairs:
        into[(int(r["to_year"]), r["to_id"][:11])].append(r)
    pending: dict[tuple[int, str], list[dict]] = defaultdict(list)
    for r in review:
        code, b = r["from_id"][:11], int(r["to_year"])
        wanted = set(r["candidates"].split("、"))
        for c, n in names[b].items():
            if n in wanted and c[:8] == code[:8]:
                pending[(b, c)].append(r)
    years = sorted(names)
    out = {}
    for final in names[years[-1]]:
        log, at = [], {final}
        for a, b in reversed(list(zip(years, years[1:], strict=False))):
            before = set()
            for code in sorted(at):
                links = into[(b, code)]
                plain = (
                    len(links) == 1
                    and links[0]["method"] == "code_name"
                    and links[0]["confidence"] != "low"
                    and not pending[(b, code)]
                )
                before |= {r["from_id"][:11] for r in links}
                if plain:
                    continue
                for r in links:
                    log.append(
                        {
                            "y": [a, b],
                            "from": names[a][r["from_id"][:11]],
                            "to": names[b][code],
                            "w": round(float(r["weight"]), 4),
                            "m": r["method"],
                            "q": r["confidence"],
                            "s": r["source"],
                        }
                    )
                for r in pending[(b, code)]:
                    before.add(r["from_id"][:11])
                    log.append(
                        {
                            "y": [a, b],
                            "from": names[a][r["from_id"][:11]],
                            "to": names[b][code],
                            "w": None,
                            "m": "review",
                            "q": None,
                            "s": "；".join(filter(None, [r["reason"], r["source"]])),
                        }
                    )
            at = before
        out[final] = log
    return out


def back(pairs: list[dict], review: list[dict], year: int, names: dict[int, dict]) -> dict:
    """基準年之後的村里，可能來自哪些基準年的村里。"""
    out: dict[str, set[str]] = {c: set() for c in names[year]}
    for r in pairs:
        if r["from_year"] == str(year):
            out[r["from_id"][:11]].add(r["to_id"][:11])
    for r in review:
        if r["from_year"] == str(year):
            code, wanted = r["from_id"][:11], set(r["candidates"].split("、"))
            out[code] |= {c for c, n in names[BASE].items() if n in wanted and c[:8] == code[:8]}
    return out


def after_base(
    pairs: list[dict], review: list[dict], year: int, names: dict[int, dict]
) -> dict[str, list]:
    """基準年之後的變動紀錄。對應表是往回對，紀錄仍由舊寫到新。"""
    out: dict[str, list] = defaultdict(list)
    for r in pairs:
        old, new = r["to_id"][:11], r["from_id"][:11]
        if r["from_year"] == str(year) and r["method"] != "code_name":
            method = "keep" if old == new else "separate"
            out[old].append((names[year][new], method, r["confidence"], r["source"]))
    for r in review:
        if r["from_year"] == str(year):
            wanted = set(r["candidates"].split("、"))
            for code, name in names[BASE].items():
                if name in wanted and code[:8] == r["from_id"][:8]:
                    why = f"{r['reason']}；{r['source']}"
                    out[code].append((names[year][r["from_id"][:11]], "review", None, why))
    return {
        code: [
            {
                "y": [BASE, year],
                "from": names[BASE][code],
                **{"to": to, "w": None, "m": method, "q": level, "s": source},
            }
            for to, method, level, source in found
        ]
        for code, found in out.items()
    }


def main(web: Path) -> list[str]:
    years = sorted(YEARS)
    last = BASE
    past = [y for y in years if y <= BASE]
    names = {
        y: {
            c: n
            for group in json.loads((web / f"{y}/villages.json").read_text("utf-8")).values()
            for c, n in group.items()
        }
        for y in years
    }
    pairs, latest, review = (
        rows_of(f"{n}.csv") for n in ("crosswalk", "crosswalk_latest", "review")
    )
    then = {y: names[y] for y in past}
    reach = potential(pairs, review, then)
    log = history(
        *([r for r in t if int(r["to_year"]) > int(r["from_year"])] for t in (pairs, review)), then
    )
    for year in years[len(past) :]:
        reach[year] = back(pairs, review, year, names)
        for code, found in after_base(pairs, review, year, names).items():
            log[code] += found

    weights: dict[int, dict[str, list[tuple[str, float]]]] = defaultdict(lambda: defaultdict(list))
    how: dict[int, dict[str, list[dict]]] = defaultdict(lambda: defaultdict(list))
    for r in latest:
        year, new = int(r["from_year"]), r["to_id"][:11]
        weights[year][r["from_id"][:11]].append((new, float(r["weight"])))
        how[year][new].append(r)

    errors: list[str] = []
    party_names: dict[str, list[str]] = defaultdict(list)
    towns: dict[str, dict] = {}
    for code, name in names[last].items():
        town = towns.setdefault(code[:8], {"areas": {}, "villages": {}})
        town["villages"][code] = {"name": name, "years": {}, "log": log[code]}

    for year in years:
        moved = {c: [(c, 1.0)] for c in names[year]} if year == last else weights[year]
        whole = {old: new[0][0] for old, new in moved.items() if len(new) == 1}
        areas, votes, parties, merged = load_year(web, year, whole)
        for p, n in parties.items():
            if n not in party_names[p]:
                party_names[p].insert(0, n)
        for town_code, town in towns.items():
            town["areas"][year] = {
                kind: {
                    level: t[code].dump()
                    for level, code in (
                        ("town", town_code),
                        ("county", town_code[:5]),
                        ("nation", "00000"),
                    )
                    if code in t
                }
                for kind, t in areas.items()
                if town_code in t
            }
        lost = set() if year == last else {c for c in names[year] if not weights[year].get(c)}
        doubtful = {n for c in lost for n in reach[year][c]}
        converted: dict[str, dict[str, Tally]] = defaultdict(lambda: defaultdict(Tally))
        blocked: dict[str, set[str]] = defaultdict(set)
        for kind, found in votes.items():
            for old, t in found.items():
                for new, w in moved.get(old, []):
                    converted[kind][new].add(t, w)
            for k, old in merged:
                if k == kind:
                    blocked[kind] |= {new for new, _ in moved.get(old, [])}
            # 對得到的舊村里，換算前後逐政黨票數必須相同
            before, after = Tally(), Tally()
            for old, t in found.items():
                if old not in lost:
                    before.add(t)
            for t in converted[kind].values():
                after.add(t)
            gap = max(
                [abs(a - b) for a, b in zip(before.counts, after.counts, strict=True)]
                + [abs(n - after.votes[p]) for p, n in before.votes.items()]
            )
            if gap > 1e-4:
                errors.append(f"{year} {kind} 檔案頁換算前後差 {gap}")
        for code in names[last]:
            links = how[year][code]
            entry: dict = {}
            if code in doubtful or (year != last and not links):
                entry["s"] = "unresolved"
            else:
                plain = year == last or (
                    len(links) == 1
                    and links[0]["method"] in ("code_name", "rename")
                    and float(links[0]["weight"]) == 1
                )
                entry["s"] = "same" if plain else "converted"
                if year != last:
                    entry["q"] = min((r["confidence"] for r in links), key=LEVELS.index)
                if not plain:
                    entry["from"] = [
                        [names[year][r["from_id"][:11]], round(float(r["weight"]), 4)]
                        for r in links
                    ]
                entry["r"] = {
                    kind: "merged" if code in blocked[kind] else converted[kind][code].dump()
                    for kind in votes
                    if code in blocked[kind] or code in converted[kind]
                }
            towns[code[:8]]["villages"][code]["years"][year] = entry

    used: dict[str, str] = {p: "／".join(n) for p, n in party_names.items()}
    for code, town in towns.items():
        seen = {
            str(p)
            for v in town["villages"].values()
            for y in v["years"].values()
            for t in y.get("r", {}).values()
            if t != "merged"
            for p in t[4]
        }
        town["parties"] = {p: used[p] for p in sorted(seen, key=int)}
        dump(web / f"profile/{code}.json", town)
    links = {
        year: {old: sorted(news) for old, news in reach[year].items() if sorted(news) != [old]}
        for year in years
        if year != last
    }
    dump(web / "profile/links.json", links)
    return errors
