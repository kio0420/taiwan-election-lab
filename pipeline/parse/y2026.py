"""解析 2026 年地方選舉，輸出 data/interim/2026/*.parquet。

中選會的 votedata.zip 還沒有這一年。縣市長與議員的票數來自專案擁有者的整理檔（data/raw/kioo），
行政區代碼、政黨代碼、當選註記與其他選舉的票數來自中選會選舉資料庫網站（data/raw/official/2026）。

兩種來源都先轉成得票檔的欄位順序，再交給同一個解析器。src_line 是投票所在檔案內的順序，從 1 起算。
"""

import json
from pathlib import Path

from pipeline.elections import KINDS, YEARS
from pipeline.names import canonical
from pipeline.parse.cec import Parser
from pipeline.parse.source import Row, Rows, fix_name

RAW = Path("data/raw")
OFFICIAL = RAW / "official/2026"
OWNER = RAW / "kioo"
FROM_OWNER = ("mayor", "council_district", "council_lowland", "council_highland")
SOURCE = {True: "github.com/kio0420/kioo", False: "db.cec.gov.tw"}
# 整理檔有 27 個原住民議員的合併投票所少寫了村里名（票數與官網相同），村里以官網為準
SHORT_NAMES = {
    "council_lowland": {
        *("10007-0094", "10007-0139", "10007-0400", "10007-0931", "10007-1051"),
        *("10008-0349", "10009-0288", "10009-0412", "10013-0383", "64000-0992"),
        *("65000-0942", "65000-1779", "66000-1205"),
    },
    "council_highland": {
        *("10007-0273", "10008-0349", "10009-0203", "10009-0226", "10010-0045"),
        *("10010-0349", "10013-0381", "10013-0605", "10017-0126", "64000-1294"),
        *("65000-0136", "65000-0958", "65000-1649", "67000-0464"),
    },
}
# 整理檔與官網票數不同的投票所，改用官網的數字：（選舉, 縣市-投票所）（data/known_issues.yaml）
CORRECTED = {("mayor", "63000-0929")}
INDEPENDENT = "無黨籍及未經政黨推薦"

Place = tuple[str, str]
"""（縣市 5 碼, 投票所 4 碼）"""


def flat(path: Path) -> list[dict]:
    return [r for group in json.loads(path.read_text("utf-8")).values() for r in group]


def files(kind: str, table: str, level: str) -> list[Path]:
    paths = sorted(OFFICIAL.glob(f"{kind}-{table}-{level}*.json"))
    if not paths:
        raise FileNotFoundError(f"缺少 {OFFICIAL}/{kind}-{table}-{level}")
    return paths


def codes(r: dict) -> Row:
    return [r[f"{k}_code"] for k in ("prv", "city", "area", "dept", "li")]


def county_of(r: dict) -> str:
    return r["prv_code"] + r["city_code"]


def cand_level(kind: str) -> str:
    return {"county": "C", "town": "D", "village": "L"}.get(KINDS[kind][1], "A")


def same_places(ours: str, theirs: str, short: bool = False) -> bool:
    """合併投票所的村里名稱順序可能不同。short：整理檔已知少寫了幾個。"""
    mine, official = ({canonical(n) for n in text.split("、")} for text in (ours, theirs))
    return mine < official if short else mine == official


def turnout(kind: str) -> dict[tuple[Place, str], tuple[Path, int, Row]]:
    """官網每個投票所的概況。鍵另含村里代碼，因為村里長選舉有投票所服務兩個里。"""
    out = {}
    for path in files(kind, "profiles", "T"):
        for line, r in enumerate(flat(path), 1):
            counts = ("valid_ticket", "invalid_ticket", "vote_ticket", "votable_population")
            row = [*codes(r), r["tbox_no"], *(str(r[k]) for k in counts)]
            key = ((county_of(r), r["tbox_no"]), r["dept_code"] + r["li_code"])
            if key in out:
                raise ValueError(f"官網投票所重複：{kind} {key}")
            out[key] = (path, line, row)
    return out


class OwnerFile:
    """專案擁有者整理檔的一場選舉（一個縣市的縣市長，或一個議員選舉區）。"""

    def __init__(self, path: Path, county: str, area: str, data: dict):
        self.path, self.county, self.area = path, county, area
        self.cands, self.stations = data["cands"], data["stations"]
        towns = data["towns"]
        self.towns = [
            dict(zip(towns, row, strict=True)) for row in zip(*towns.values(), strict=True)
        ]
        self.total = data["total"]

    def rows(self) -> list[tuple[int, str, str, str, list[int], list[int]]]:
        """（順序, 鄉鎮, 村里, 投票所編號, 有效・無效・投票・選舉人數, 各候選人得票）。"""
        s = self.stations
        return [
            (i, town, village, st.zfill(4), list(counts), votes)
            for i, (town, village, st, votes, *counts) in enumerate(
                zip(
                    *(s[k] for k in ("town", "village", "st", "votes")),
                    *(s[k] for k in ("valid", "invalid", "cast", "electors")),
                    strict=True,
                ),
                1,
            )
        ]


def owner_files() -> dict[str, list[OwnerFile]]:
    """各選舉種類的檔案。原住民選舉區的類型以官網為準，整理檔裡是推斷的。"""
    kind_of = {
        (county_of(r), r["area_code"]): kind
        for kind in FROM_OWNER[1:]
        for path in files(kind, "profiles", "A")
        for r in flat(path)
    }
    out: dict[str, list[OwnerFile]] = {k: [] for k in FROM_OWNER}
    for index in sorted(OWNER.glob("*/_county.json")):
        data = json.loads(index.read_text("utf-8"))
        county = data["code"]
        out["mayor"].append(OwnerFile(index, county, "00", data["mayor"]))
        for path in sorted(index.parent.glob("第*選舉區.json")):
            area = path.stem.removeprefix("第").removesuffix("選舉區").zfill(2)
            district = json.loads(path.read_text("utf-8"))
            out[kind_of.pop((county, area))].append(OwnerFile(path, county, area, district))
    if kind_of:
        raise ValueError(f"整理檔缺少選舉區：{sorted(kind_of)}")
    return out


class Parser2026(Parser):
    def __init__(self) -> None:
        super().__init__(YEARS[2026])
        self.contests = {}
        self.owner = owner_files()

    def src(self, path: Path, line: int) -> dict:
        return {"src_file": path.relative_to(RAW).as_posix(), "src_line": line}

    def read_places(self) -> dict[str, dict[tuple[str, ...], str]]:
        """登記縣市、鄉鎮與村里，回傳各選舉的 {(省市, 縣市, 鄉鎮, 村里): 名稱}。"""
        for path in files("mayor", "profiles", "C"):
            for r in flat(path):
                self.areas[county_of(r)] = {"level": "county", "name": r["area_name"]}
        for path in files("mayor", "profiles", "D"):
            for r in flat(path):
                code = county_of(r) + r["dept_code"]
                self.areas[code] = {"level": "town", "name": r["area_name"]}
        names: dict[str, dict[tuple[str, ...], str]] = {}
        # 村里長最先：每個村里各選一位，名單最完整，合併投票所才找得到成員
        for kind in sorted(KINDS_2026, key=lambda k: k != "village_chief"):
            here = names[kind] = {}
            for path in files(kind, "profiles", "L"):
                for line, r in enumerate(flat(path), 1):
                    prv, city, _, town, village = codes(r)
                    name = fix_name(r["area_name"], self.pua)
                    if here.setdefault((prv, city, town, village), name) != name:
                        raise ValueError(f"同一代碼有兩個名稱：{prv}{city}{town}{village}")
                    if "、" not in name:
                        code = prv + city + town + village[1:]
                        self.add_village(code, name, self.src(path, line))
        # 合併投票所的名稱改用同一鄉鎮登記的寫法
        for here in names.values():
            for (prv, city, town, village), name in here.items():
                if "、" in name and "各里" not in name:
                    known = {canonical(n): n for n in self.towns[prv + city + town]}
                    parts = [known.get(canonical(n), n) for n in name.split("、")]
                    here[(prv, city, town, village)] = "、".join(parts)
        return names

    def read_candidates(self, kind: str) -> None:
        for path in files(kind, "tickets", cand_level(kind)):
            rows: Rows = []
            for line, r in enumerate(flat(path), 1):
                if self.parties.setdefault(r["party_code"], r["party_name"]) != r["party_name"]:
                    raise ValueError(f"政黨代號重複：{r['party_code']}")
                row = [*codes(r), str(r["cand_no"]), r["cand_name"].strip(), str(r["party_code"])]
                rows.append((line, [*row, *[""] * 6, r["is_victor"].strip(), r["is_vice"].strip()]))
            self.add_contests(kind, {}, path, rows)

    def check_candidates(self, kind: str) -> None:
        """兩個來源的號次、姓名、政黨要相同。"""
        theirs = {}
        for path in files(kind, "tickets", cand_level(kind)):
            for r in flat(path):
                key = (county_of(r), r["area_code"], r["cand_no"])
                theirs[key] = (r["cand_name"], r["party_name"])
        ours = {}
        for f in self.owner[kind]:
            for c in f.cands:
                party = INDEPENDENT if c["party"] == "無黨籍" else c["party"]
                ours[(f.county, f.area, c["no"])] = (c["name"], party)

        def plain(found: tuple[str, str]) -> tuple[str, ...]:
            return tuple("".join(canonical(x).split()) for x in found)

        if bad := [
            (k, ours.get(k), theirs.get(k))
            for k in sorted(ours.keys() | theirs.keys())
            if k not in ours or k not in theirs or plain(ours[k]) != plain(theirs[k])
        ]:
            raise ValueError(f"{kind} 候選人與官網不同 {len(bad)} 筆：{bad[:8]}")

    def read_owner(self, kind: str, names: dict[tuple[str, ...], str]) -> None:
        """票數用整理檔的，行政區代碼依縣市與投票所編號查官網。鄉鎮與村里名稱要對得上。"""
        found = turnout(kind)
        where = {place: row for (place, _), (_, _, row) in found.items()}
        for f in self.owner[kind]:
            prof, votes = [], []
            for line, town, village, box, counts, tally in f.rows():
                place = where.pop((f.county, box))[:5]
                official = names[(place[0], place[1], place[3], place[4])]
                expected = self.areas[f.county + place[3]]["name"]
                short = f"{f.county}-{box}" in SHORT_NAMES.get(kind, ())
                # 整理檔有些里名仍是私用區字元
                village = village.translate(self.pua)
                if town != expected or not same_places(village, official, short):
                    raise ValueError(f"{f.path} 第 {box} 投票所的地點不同：{village}、{official}")
                if place[2] != f.area:
                    raise ValueError(f"{f.path} 第 {box} 投票所的選舉區不同：{place}")
                if (kind, f"{f.county}-{box}") in CORRECTED:
                    continue
                prof.append((line, [*place, box, *map(str, counts)]))
                votes += [
                    (line, [*place, box, str(c["no"]), str(n)])
                    for c, n in zip(f.cands, tally, strict=True)
                ]
            self.add_stations(kind, names, (f.path, prof), (f.path, votes))
        if where:
            raise ValueError(f"{kind} 整理檔缺少投票所：{sorted(where)[:5]}")
        fixed = {box for k, box in CORRECTED if k == kind}
        if fixed:
            self.read_official(kind, names, fixed)

    def read_official(
        self, kind: str, names: dict[tuple[str, ...], str], only: set[str] | None = None
    ) -> None:
        """only：只取這幾個投票所（縣市-編號）。"""

        def wanted(r: Row) -> bool:
            return only is None or f"{r[0]}{r[1]}-{r[5]}" in only

        found = [x for x in turnout(kind).values() if wanted(x[2])]
        for path in dict.fromkeys(p for p, _, _ in found):
            tickets = path.with_name(path.name.replace("-profiles-", "-tickets-"))
            prof = [(line, row) for p, line, row in found if p == path]
            votes = [
                (line, [*codes(r), r["tbox_no"], str(r["cand_no"]), str(r["ticket_num"])])
                for line, r in enumerate(flat(tickets), 1)
            ]
            votes = [(line, row) for line, row in votes if wanted(row)]
            self.add_stations(kind, names, (path, prof), (tickets, votes))

    def read(self) -> None:
        names = self.read_places()
        for kind in KINDS_2026:
            self.t["elections"].append(
                {
                    "election_id": f"2026-{kind}",
                    "date": self.year.date,
                    "type": kind,
                    "name": KINDS[kind][0],
                    "source_id": SOURCE[kind in FROM_OWNER],
                }
            )
            self.read_candidates(kind)
            if kind in FROM_OWNER:
                self.check_candidates(kind)
                self.read_owner(kind, names[kind])
            else:
                self.read_official(kind, names[kind])


KINDS_2026 = tuple(YEARS[2026].folders)
