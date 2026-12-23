"""下載原始檔到 data/raw/，並在 manifest.json 記錄網址、下載時間與 SHA-256。

已存在的檔案不會覆寫；若內容與 manifest 不符則報錯，因為 data/raw/ 只讀。
"""

import hashlib
import json
import shutil
import subprocess
import sys
import tempfile
import zipfile
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import quote

RAW = Path("data/raw")
MANIFEST = RAW / "manifest.json"

CEC = "https://data.cec.gov.tw/"
SOURCES = {
    "cec/votedata.zip": CEC + "選舉資料庫/votedata.zip",
    "cec/stations_2024.csv": CEC + "第16任總統副總統及第11屆立法委員選舉投開票所/113.csv",
    "cec/stations_2014.csv": CEC + "103年地方公職人員選舉投開票所設置地點/103年.csv",
    "cec/legislative_districts_11.csv": CEC + "第11屆立法委員選舉區範圍/立法委員選舉區範圍.csv",
}

# 開發用簡化界圖（MIT，轉製自國土測繪中心村里界圖）。取得官方 SHP 後改用官方檔。
ATLAS = "https://cdn.jsdelivr.net/npm/taiwan-atlas@2021.9.20/"
SOURCES |= {
    f"atlas/{f}-10t.json": f"{ATLAS}{f}-10t.json" for f in ("counties", "towns", "villages")
}

# 中選會選舉資料庫網站的全國與縣市總數，只用來獨立核對，不併入發布資料。
CEC_DB = "https://db.cec.gov.tw/static/elections/data/"
OFFICIAL_2024 = {
    "president": "ELC/P0/00/4d83db17c1707e3defae5dc4d4e9c800",
    "ly_district": "ELC/L0/L1/9c96a2080bfc199c590ec54f3a2bda7b",
    "ly_lowland": "ELC/L0/L2/9f382748c91a4096d8a4f203530a57ab",
    "ly_highland": "ELC/L0/L3/7fbfcdb409c14531893107df396133cb",
    "ly_party": "ELC/L0/L4/e753a8e7a7bcc09fa51d1aea0024a843",
}
SOURCES |= {
    f"official/2024/{kind}-{table}-{level}.json": (
        f"{CEC_DB}{table}/{path}/{level}/00_000_00_000_0000.json"
    )
    for kind, path in OFFICIAL_2024.items()
    for table in ("tickets", "profiles")
    for level in ("N", "C")
}

# 區域立委的縣市檔不分選區，逐選區得票要從各縣市的 A 層檔案取得。
COUNTIES = [
    *("63_000", "64_000", "65_000", "66_000", "67_000", "68_000", "09_007", "09_020"),
    *(f"10_{n:03d}" for n in (2, 4, 5, 7, 8, 9, 10, 13, 14, 15, 16, 17, 18, 20)),
]
SOURCES |= {
    f"official/2024/ly_district-tickets-A-{c}.json": (
        f"{CEC_DB}tickets/{OFFICIAL_2024['ly_district']}/A/{c}_00_000_0000.json"
    )
    for c in COUNTIES
}


def sha256(path: Path) -> str:
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def fetch(url: str, dest: Path) -> None:
    """用 curl 下載。中選會主機會先發 cookie 再轉址，所以要開 cookie 引擎。"""
    dest.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        part = Path(tmp) / "part"
        cmd = ["curl", "-fsSL", "--retry", "3", "--max-redirs", "5", "-b", "", "-o", str(part)]
        subprocess.run([*cmd, quote(url, safe=":/?=&%@")], check=True)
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


def main() -> int:
    manifest = json.loads(MANIFEST.read_text("utf-8")) if MANIFEST.exists() else {}
    changed = []
    for name, url in SOURCES.items():
        dest = RAW / name
        if not dest.exists():
            print("下載", name)
            fetch(url, dest)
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
