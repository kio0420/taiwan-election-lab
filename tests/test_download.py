import io
import json
import zipfile

import pytest

from pipeline.fetch import download
from pipeline.fetch.download import extract, zip_name


def test_big5_name_is_restored():
    info = zipfile.ZipInfo("總統".encode("cp950").decode("cp437"))
    assert zip_name(info) == "總統"


def test_extract_rejects_path_traversal(tmp_path):
    archive = tmp_path / "x.zip"
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("../evil.csv", "x")
    archive.write_bytes(buf.getvalue())
    with pytest.raises(ValueError):
        extract(archive, tmp_path / "out")


def test_every_official_file_has_its_own_name(monkeypatch, tmp_path):
    single, split = download.official_sources()
    rows = {"x": [{"prv_code": "63", "city_code": "000"}], "y": []}
    monkeypatch.setattr(download, "RAW", tmp_path)
    for _, index, _ in split:
        path = tmp_path / index
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("{}")
    assert download.expand(split) == {}
    # 直轄市與縣市兩個來源不能寫到同一個檔案
    for _, index, _ in split:
        (tmp_path / index).write_text(json.dumps(rows))
    with pytest.raises(ValueError):
        download.expand(split)
