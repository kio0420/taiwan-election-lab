import io
import zipfile

import pytest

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
