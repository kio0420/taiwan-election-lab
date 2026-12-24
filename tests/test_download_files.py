"""可下載的資料：讀回後不變、欄位都有說明、內容相同時檔案也相同。"""

import zipfile

import polars as pl
import pytest

from pipeline.publish import download

TABLE = pl.DataFrame(
    {
        "code": ["09007010", "63000010"],
        "level": ["town", None],
        "name": ["南竿鄉", "松山區,「測試」"],
    }
)


@pytest.mark.parametrize("kind", download.FORMATS)
def test_round_trip_keeps_leading_zeros_and_missing_values(tmp_path, kind):
    path = tmp_path / "a.zip"
    body = {f"areas.{kind}": download.encode(TABLE, kind)}
    download.write_zip(path, body, kind == "parquet")
    first = path.read_bytes()
    assert download.check_zip(path, kind, {"areas": TABLE}) == []
    assert download.check_zip(path, kind, {"areas": TABLE.with_columns(name=pl.lit("甲"))})
    download.write_zip(path, body, kind == "parquet")
    assert path.read_bytes() == first


def test_csv_opens_in_excel(tmp_path):
    path = tmp_path / "a.zip"
    download.write_zip(path, {"areas.csv": download.encode(TABLE, "csv")}, False)
    assert zipfile.ZipFile(path).read("areas.csv").startswith(b"\xef\xbb\xbf")


def test_missing_or_misplaced_description_is_reported():
    assert download.undocumented({"areas": TABLE}) == []
    assert download.undocumented({"areas": TABLE.with_columns(extra=1)})
    assert download.undocumented({"nothing": TABLE})


def test_every_field_has_a_description():
    rows = download.fields()
    assert all(f["description"] for f in rows)
    assert len({(f["table"], f["column"]) for f in rows}) == len(rows)


def test_seats_add_up():
    totals = (
        download.seats()
        .group_by("year")
        .agg(pl.sum("district_seats", "indigenous_seats", "list_seats"))
    )
    assert {r[1:] for r in totals.iter_rows()} == {(73, 6, 34)}
