# 台灣選舉資料平台＋選制實驗室

把台灣歷屆選舉整理成可跨年份比較、可追溯出處的資料，並讓使用者改變選舉規則，看同一批選票的不同結果。

目前進度：T16（2009 至 2024 年八次選舉的地圖與雙地圖比較、每個村里的歷年檔案頁、2008 至 2024 年立委席次的選制實驗室、選區重畫與自動產生選區圖的比較、挑戰模式、資料下載與方法說明，以及 2009 至 2024 年村里對應表）。規格見 [SPEC.md](SPEC.md)，資料現況見 [docs/DATA_SOURCES.md](docs/DATA_SOURCES.md)。

## 開發

需要 [uv](https://docs.astral.sh/uv/)、curl 與 Node.js 22 以上。

```bash
uv sync
uv run pytest
uv run python -m pipeline.fetch.download # 約 240 MB，含近 900 個官網核對檔
uv run python -m pipeline.parse.cec      # 八個年份；可只指定年份，例如 2022
uv run python -m pipeline.publish.legislative
uv run python -m pipeline.crosswalk.population
uv run python -m pipeline.crosswalk.build # 村里對應表，網站的檔案頁需要
uv run python -m pipeline.publish.web    # 先驗證，全部通過才產生網站資料
npm ci
npm run check
npm run dev
```

## 無障礙與效能檢查

需要先產生網站資料並執行 `npm run build`。第一次使用前先安裝瀏覽器：`npx playwright install chromium`。

```bash
npm run audit -w apps/web
```

## 方法與欄位

- [方法說明](docs/METHODOLOGY.md)
- [欄位說明](docs/data_dictionary.csv)

## 村里對應表

```bash
uv run python -m pipeline.crosswalk.population # 讀逐里人口
uv run python -m pipeline.crosswalk.build      # 建表，輸出到 data/published/crosswalk/
uv run python -m pipeline.crosswalk.check      # 權重合計、村里齊全、票數守恆
uv run python -m pipeline.crosswalk.review     # 產生人工審查頁 review.html
```

無法確定的村里列在 [`review.csv`](data/published/crosswalk/review.csv)。用瀏覽器開啟 `review.html` 填寫並匯出，
把檔案存成 `data/crosswalk_manual.csv`，再重跑建表與檢查。做法與限制見 [docs/DECISIONS.md](docs/DECISIONS.md) D016 至 D018。
