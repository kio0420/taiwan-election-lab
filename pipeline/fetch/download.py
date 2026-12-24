"""下載原始檔到 data/raw/，並在 manifest.json 記錄網址、下載時間與 SHA-256。

已存在的檔案不會覆寫；若內容與 manifest 不符則報錯，因為 data/raw/ 只讀。
"""

import gzip
import hashlib
import json
import shutil
import subprocess
import sys
import tempfile
import zipfile
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import quote

from pipeline.elections import COARSE_2010, YEARS

RAW = Path("data/raw")
MANIFEST = RAW / "manifest.json"

CEC = "https://data.cec.gov.tw/"
SOURCES = {
    "cec/votedata.zip": CEC + "選舉資料庫/votedata.zip",
    "cec/stations_2024.csv": CEC + "第16任總統副總統及第11屆立法委員選舉投開票所/113.csv",
    "cec/stations_2014.csv": CEC + "103年地方公職人員選舉投開票所設置地點/103年.csv",
    "cec/legislative_districts_11.csv": CEC + "第11屆立法委員選舉區範圍/立法委員選舉區範圍.csv",
}

# 2021 年版簡化界圖（MIT，轉製自國土測繪中心村里界圖）。只用來判斷新設的里原本屬於哪裡。
ATLAS = "https://cdn.jsdelivr.net/npm/taiwan-atlas@2021.9.20/"
SOURCES |= {
    f"atlas/{f}-10t.json": f"{ATLAS}{f}-10t.json" for f in ("counties", "towns", "villages")
}

# 舊版簡化程度較低，用來補上新版漏掉的小里
SOURCES["atlas/villages-fine.json"] = (
    "https://cdn.jsdelivr.net/npm/taiwan-atlas@0.0.1/villages-mercator-10t.json"
)

# 中選會選舉資料庫網站的數字，只用來獨立核對，不併入發布資料。
CEC_DB = "https://db.cec.gov.tw/static/elections/data/"
NATION = "00_000_00_000_0000"
# 核對層級：N 全國、C 縣市、A 選舉區、D 鄉鎮市區；A 與 D 各縣市一檔
LEVELS = {
    "mayor": {"tickets": "C", "profiles": "C"},
    "township": {"tickets": "D", "profiles": "CD"},
    "ly_district": {"tickets": "NCA", "profiles": "NC"},
    **dict.fromkeys(
        ("president", "ly_party", "ly_lowland", "ly_highland"),
        {"tickets": "NC", "profiles": "NC"},
    ),
    **dict.fromkeys(
        (
            "council_district",
            "council_lowland",
            "council_highland",
            "rep_district",
            "rep_lowland",
        ),
        {"tickets": "A", "profiles": "CA"},
    ),
    "village_chief": {"tickets": "L", "profiles": "CL"},
}

# 專案擁有者整理的 2026 年縣市長與議員逐投票所得票，固定在一個版本。
# 原始檔是中選會的「全國投開票所一覽表」
OWNER_COMMIT = "db29db42d8c67064efdd52807568be39bb952e5e"
OWNER = f"https://raw.githubusercontent.com/kio0420/kioo/{OWNER_COMMIT}/council/data/"
SOURCES |= {
    f"kioo/{name}": f"{OWNER}{name}"
    for name in json.loads(Path("pipeline/fetch/kioo_files.json").read_text("utf-8"))
}


def official_sources() -> tuple[dict[str, str], list[tuple[str, str, str]]]:
    """回傳（全國一檔的來源, 各縣市一檔的網址樣板）。

    有哪些縣市要看該選舉的縣市概況檔，所以第二項等第一項下載後才能展開。
    """
    single, split = {}, []
    for kind, _, _, theme in COARSE_2010:
        single[f"official/2010/{kind}-area-profiles.json"] = (
            f"{CEC_DB}profiles/ELC/{theme}/C/{NATION}.json"
        )
    for year in YEARS.values():
        for kind, themes in year.official.items():
            for i, theme in enumerate(themes, 1):
                suffix = f"-{i}" if len(themes) > 1 else ""
                index = f"official/{year.year}/{kind}-profiles-C{suffix}.json"
                for table, levels in LEVELS[kind].items():
                    if year.by_station:  # T 投票所；L 村里與 D 鄉鎮用來取得名稱
                        towns = "D" if kind == "mayor" else ""
                        levels = "".join(dict.fromkeys(levels + towns + "LT"))
                    for level in levels:
                        name = f"official/{year.year}/{kind}-{table}-{level}"
                        url = f"{CEC_DB}{table}/ELC/{theme}/{level}/"
                        if level in "NC":
                            single[f"{name}{suffix}.json"] = f"{url}{NATION}.json"
                        else:
                            split.append((f"{name}-{{}}.json", index, url + "{}_00_000_0000.json"))
    return single, split


def expand(split: list[tuple[str, str, str]]) -> dict[str, str]:
    out = {}
    for name, index, url in split:
        rows = json.loads((RAW / index).read_text("utf-8")).values()
        for county in sorted({f"{r['prv_code']}_{r['city_code']}" for g in rows for r in g}):
            if name.format(county) in out:
                raise ValueError(f"兩個來源要存成同一個檔案：{name.format(county)}")
            out[name.format(county)] = url.format(county)
    return out


# 戶政司逐里人口：107 年起含區域代碼（ODRP014），之前只有名稱（ODRP005，106 年起才有）。
# 選舉月份之外，另取每次村里增減的前一月與當月，用來計算拆分權重與檢查界線調整。
RIS = "https://www.ris.gov.tw/rs-opendata/api/v1/datastore/"
RIS_MONTHS = (
    *(10601, 10602, 10603, 10605, 10606, 10612, 10701, 10702, 10703, 10704, 10705),
    *(10706, 10707, 10711, 10901, 11001, 11002, 11008, 11009, 11010, 11102, 11103),
    *(11104, 11105, 11106, 11107, 11111, 11301),
)
# 臺南市 107 年里鄰編組及調整，各區新舊里對照（臺南市政府民政局）
TAINAN = "https://w3fs.tainan.gov.tw/Download.ashx?"
TAINAN_FILES = json.loads(Path("pipeline/fetch/tainan_files.json").read_text("utf-8"))
SOURCES |= {f"tainan/{name}": TAINAN + query for name, query in TAINAN_FILES.items()}
SOURCES |= {
    f"ris/{month}-{page}.json.gz": (
        f"{RIS}{'ODRP005' if month < 10701 else 'ODRP014'}/{month}?page={page}"
    )
    for month in RIS_MONTHS
    for page in (1, 2, 3, 4)
}
# 逐里人口按原住民身分分（ODRP013）。區域立委的人口基準要扣除原住民人口（選罷法第 35 條）
SOURCES |= {
    f"ris_status/11301-{page}.json.gz": f"{RIS}ODRP013/11301?page={page}" for page in (1, 2, 3, 4)
}


def sha256(path: Path) -> str:
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def ris_error(body: bytes) -> str | None:
    """戶政司忙線時也回 HTTP 200，內容卻是錯誤訊息；這種回應不可存成資料。"""
    data = json.loads(body.decode("utf-8-sig"))
    return None if data["responseCode"] == "OD-0101-S" else data["responseMessage"]


def fetch(url: str, dest: Path) -> None:
    """用 curl 下載。中選會主機會先發 cookie 再轉址，所以要開 cookie 引擎。"""
    dest.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        part = Path(tmp) / "part"
        cmd = ["curl", "-fsSL", "--retry", "3", "--max-redirs", "5", "-b", "", "-o", str(part)]
        subprocess.run([*cmd, quote(url, safe=":/?=&%@")], check=True)
        if dest.parts[-2].startswith("ris") and (error := ris_error(part.read_bytes())):
            raise ValueError(f"{dest.name}：{error}")
        if dest.suffix == ".gz":  # 每月約 40 MB，壓縮後保存；mtime 固定，雜湊才可重現
            dest.write_bytes(gzip.compress(part.read_bytes(), mtime=0))
        else:
            shutil.move(part, dest)
    dest.chmod(0o444)


def zip_name(info: zipfile.ZipInfo) -> str:
    """還原未標示 UTF-8 的 Big5 檔名。"""
    if info.flag_bits & 0x800:
        return info.filename
    try:
        return info.filename.encode("cp437").decode("cp950")
    except UnicodeError:
        return info.filename


def extract(archive: Path, dest: Path) -> None:
    root = dest.resolve()
    with zipfile.ZipFile(archive) as z:
        for info in z.infolist():
            target = (dest / zip_name(info)).resolve()
            if not target.is_relative_to(root):
                raise ValueError(f"壓縮檔含有不安全的路徑：{info.filename}")
            if info.is_dir() or target.exists():
                continue
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(z.read(info))
            target.chmod(0o444)


def fetch_missing(sources: dict[str, str]) -> None:
    missing = [(url, RAW / name) for name, url in sources.items() if not (RAW / name).exists()]
    if missing:
        print(f"下載 {len(missing)} 個檔案", flush=True)
    with ThreadPoolExecutor(4) as pool:
        list(pool.map(lambda job: fetch(*job), missing))


def main() -> int:
    manifest = json.loads(MANIFEST.read_text("utf-8")) if MANIFEST.exists() else {}
    changed = []
    single, split = official_sources()
    sources = SOURCES | single
    fetch_missing(sources)
    counties = expand(split)
    fetch_missing(counties)
    sources |= counties
    for name, url in sources.items():
        dest = RAW / name
        digest = sha256(dest)
        known = manifest.get(name)
        if known and known["sha256"] != digest:
            changed.append(name)
            continue
        if not known:
            manifest[name] = {
                "url": url,
                "downloaded_at": datetime.now(UTC).isoformat(timespec="seconds"),
                "bytes": dest.stat().st_size,
                "sha256": digest,
            }
    MANIFEST.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", "utf-8")
    if changed:
        print("與 manifest 的 SHA-256 不符（官方可能已更新）：", *changed, file=sys.stderr)
        return 1
    extract(RAW / "cec/votedata.zip", RAW / "cec/votedata")
    return 0


if __name__ == "__main__":
    sys.exit(main())
