"""可下載的清理後資料：apps/web/public/data/download/*.zip 與 index.json。

每個年份一包、跨年份資料一包，各有 CSV 與 Parquet 兩種格式。
"""

import csv
import hashlib
import io
import json
import zipfile
from pathlib import Path

import polars as pl

from pipeline.elections import BASE, YEARS
from pipeline.fetch.download import OWNER_COMMIT
from pipeline.publish.files import dump

INTERIM = Path("data/interim")
CROSSWALK = Path("data/published/crosswalk")
SEATS = Path("data/published/legislative_elections.json")
FIELDS = Path("docs/data_dictionary.csv")
ISSUES = Path("data/known_issues.yaml")
MANIFEST = Path("data/raw/manifest.json")
# 對應表的依據，原樣附上
EVIDENCE = [
    Path("data") / n
    for n in (
        "village_changes.csv",
        "village_changes_before_2014.csv",
        "village_changes_tainan_2018.csv",
        "village_code_supplement.csv",
        "published/boundary/merges.csv",
    )
]
CROSS = "crosswalk"
FORMATS = ("csv", "parquet")
NOTICE = """此開放資料依政府資料開放授權條款 (Open Government Data License) 進行公眾釋出，\
使用者於遵守本條款各項規定之前提下，得利用之。
政府資料開放授權條款：https://data.gov.tw/license"""
CROSS_LICENSE = """\
crosswalk、crosswalk_latest、review 與 evidence 資料夾：台灣選舉資料平台（taiwan-election-lab）
村里對應表，以創用 CC 姓名標示 4.0 國際授權釋出：https://creativecommons.org/licenses/by/4.0/"""
Frames = dict[str, pl.DataFrame]


def fields() -> list[dict[str, str]]:
    with FIELDS.open(encoding="utf-8") as f:
        return list(csv.DictReader(f))


def seats() -> pl.DataFrame:
    keys = {
        "id": "party_id",
        "name": "name",
        "votes": "votes",
        "listSize": "list_size",
        "district": "district_seats",
        "indigenous": "indigenous_seats",
        "list": "list_seats",
    }
    return pl.DataFrame(
        [
            {"year": e["year"], "date": e["date"], **{new: p[old] for old, new in keys.items()}}
            for e in json.loads(SEATS.read_text("utf-8"))
            for p in e["parties"]
        ]
    )


def frames(pack: str) -> Frames:
    """一包資料的所有資料表；空的資料表不放。"""
    if pack == CROSS:
        text = pl.String
        out = {
            name: pl.read_csv(
                CROSSWALK / f"{name}.csv",
                schema_overrides={"from_id": text, "to_id": text, "source": text, "reason": text},
            )
            for name in ("crosswalk", "crosswalk_latest", "review")
        }
        out |= {"seats": seats(), "population": pl.read_parquet(INTERIM / "population.parquet")}
    else:
        out = {p.stem: pl.read_parquet(p) for p in sorted((INTERIM / pack).glob("*.parquet"))}
    # 整欄都空的欄位沒有型別，有些軟體讀不了
    return {n: d.with_columns(pl.col(pl.Null).cast(pl.String)) for n, d in out.items() if d.height}


def undocumented(tables: Frames) -> list[str]:
    """欄位說明缺漏；欄位順序也要一致，說明才能對著看。"""
    known: dict[str, list[str]] = {}
    for f in fields():
        known.setdefault(f["table"], []).append(f["column"])
    return [
        f"欄位說明與資料不符：{name} {d.columns}"
        for name, d in tables.items()
        if known.get(name) != d.columns
    ]


def version() -> str:
    """原始檔下載日期加內容雜湊：任何一個數字改變，版本就不同。"""
    digest = hashlib.sha256()
    for year in sorted(YEARS):
        for path in sorted((INTERIM / str(year)).glob("*.parquet")):
            digest.update(path.read_bytes())
    for path in (*sorted(CROSSWALK.glob("*.csv")), INTERIM / "population.parquet", SEATS, FIELDS):
        digest.update(path.read_bytes())
    day = max(s["date"] for s in sources())
    return f"{day}-{digest.hexdigest()[:8]}"


OWNER = "選舉地圖專案（kio0420/kioo）"
SITE = "選舉資料庫網站"


def sources() -> list[dict]:
    manifest = json.loads(MANIFEST.read_text("utf-8"))
    votes = manifest["cec/votedata.zip"]
    people = [v for k, v in manifest.items() if k.startswith("ris/")]
    return [
        {
            "org": "中央選舉委員會",
            "title": "選舉資料庫",
            "url": "https://data.gov.tw/dataset/13119",
            "date": votes["downloaded_at"][:10],
            "sha256": votes["sha256"],
        },
        {
            "org": "內政部戶政司",
            "title": "村里戶數、單一年齡人口（新增區域代碼）",
            "url": "https://data.gov.tw/dataset/77132",
            "date": max(v["downloaded_at"] for v in people)[:10],
        },
        {
            "org": OWNER,
            "title": "2026 年縣市長與議員逐投票所得票，整理自中央選舉委員會公布的檔案",
            "url": f"https://github.com/kio0420/kioo/tree/{OWNER_COMMIT}/council",
            "date": manifest["kioo/index.json"]["downloaded_at"][:10],
        },
        {
            "org": "中央選舉委員會",
            "title": f"{SITE}，2026 年行政區代碼、當選註記與其他選舉得票",
            "url": "https://db.cec.gov.tw/",
            "date": max(v["downloaded_at"] for k, v in manifest.items() if "/2026/" in k)[:10],
        },
    ]


def belongs(source: dict, pack: str) -> bool:
    """2026 年的資料包用另外兩個來源；跨年份資料用到人口與歷屆得票。"""
    later = source["org"] == OWNER or SITE in source["title"]
    if pack == CROSS:
        return True
    return later if pack == "2026" else not later and "選舉" in source["org"]


def readme(pack: str, tables: Frames, release: str) -> str:
    what = "跨年份資料：村里對應表、立委席次、村里人口" if pack == CROSS else f"{pack} 年選舉"
    if pack == "2010":
        what = "2009 與 2010 年選舉"
    origin = [
        f"{s['org']} {s['date'][:4]} {s['title']}（{s['url']}，{s['date']} 下載）"
        for s in sources()
        if belongs(s, pack)
    ]
    rows = [f"  {name}：{d.height:,} 列" for name, d in tables.items()]
    return "\n".join(
        [
            "台灣選舉資料平台",
            f"內容：{what}",
            f"資料版本：{release}",
            "",
            "資料來源與授權",
            *origin,
            NOTICE,
            *([CROSS_LICENSE] if pack == CROSS else []),
            "本資料經重新整理，不代表原提供機關的立場。",
            "",
            "資料表（欄位說明見 fields.csv，已知問題見 known_issues.yaml）",
            *rows,
            "",
            "使用時請注意",
            "  代碼要當成文字讀取，否則開頭的 0 會消失。",
            "  空白表示沒有資料，不是 0。",
            "  投票所編號只在同一次選舉內有效，不可跨年比對。",
            "  Excel 一張工作表最多 1,048,576 列。",
            "",
        ]
    )


def encode(frame: pl.DataFrame, kind: str) -> bytes:
    out = io.BytesIO()
    if kind == "csv":
        frame.write_csv(out, include_bom=True)  # 有 BOM，Excel 才不會亂碼
    else:
        frame.write_parquet(out, compression="zstd")
    return out.getvalue()


def write_zip(path: Path, files: dict[str, bytes], packed: bool) -> None:
    """時間固定，內容相同時壓縮檔也相同。Parquet 已經壓縮過，不再壓。"""
    path.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(path, "w") as z:
        for name, data in files.items():
            info = zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0))
            store = packed and name.endswith(".parquet")
            info.compress_type = zipfile.ZIP_STORED if store else zipfile.ZIP_DEFLATED
            z.writestr(info, data)


def check_zip(path: Path, kind: str, tables: Frames) -> list[str]:
    """重新讀出壓縮檔，確認列數與每個數字欄位的合計都和來源相同。"""
    errors = []
    with zipfile.ZipFile(path) as z:
        for name, want in tables.items():
            data = io.BytesIO(z.read(f"{name}.{kind}"))
            schema = dict(want.schema)
            got = pl.read_csv(data, schema=schema) if kind == "csv" else pl.read_parquet(data)
            if not got.equals(want):
                errors.append(f"{path.name} 的 {name} 讀回後與來源不同")
    return errors


def build(pack: str, release: str, out: Path) -> tuple[dict, list[str]]:
    """產生一包，回傳（index.json 的一項, 錯誤）。"""
    tables = frames(pack)
    errors = undocumented(tables)
    here = [f for f in fields() if f["table"] in tables]
    notes = io.StringIO()
    writer = csv.DictWriter(notes, ["table", "column", "description"], lineterminator="\n")
    writer.writeheader()
    writer.writerows(here)
    extra = {
        "README.txt": readme(pack, tables, release).encode("utf-8-sig"),
        "fields.csv": notes.getvalue().encode("utf-8-sig"),
        "known_issues.yaml": ISSUES.read_bytes(),
    }
    if pack == CROSS:
        extra |= {f"evidence/{p.name}": p.read_bytes() for p in EVIDENCE}
    files = {}
    for kind in FORMATS:
        path = out / f"{pack}-{kind}.zip"
        body = {f"{name}.{kind}": encode(d, kind) for name, d in tables.items()}
        write_zip(path, extra | body, kind == "parquet")
        errors += check_zip(path, kind, tables)
        data = path.read_bytes()
        files[kind] = {
            "file": path.name,
            "bytes": len(data),
            "sha256": hashlib.sha256(data).hexdigest(),
        }
    rows = {name: d.height for name, d in tables.items()}
    return {"id": pack, "rows": rows, "files": files}, errors


def coverage() -> list[dict]:
    """各年村里能否換算到基準年（2024）的範圍。"""
    done = pl.read_csv(CROSSWALK / "crosswalk_latest.csv", columns=["from_id", "from_year"])
    found = dict(done.group_by("from_year").agg(pl.col("from_id").n_unique()).iter_rows())
    out = []
    for year in sorted(YEARS):
        if year == BASE:
            continue
        total = pl.read_parquet(INTERIM / f"{year}/villages.parquet").height
        out.append({"year": year, "villages": total, "converted": found[year]})
    return out


def write_index(web: Path, release: str, packs: list[dict]) -> None:
    dump(
        web / "download/index.json",
        {
            "version": release,
            "sources": sources(),
            "packs": packs,
            "fields": [[f["table"], f["column"], f["description"]] for f in fields()],
            "coverage": coverage(),
        },
    )
