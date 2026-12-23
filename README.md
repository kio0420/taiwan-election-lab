# 台灣選舉資料平台＋選制實驗室

把台灣歷屆選舉整理成可跨年份比較、可追溯出處的資料，並讓使用者改變選舉規則，看同一批選票的不同結果。

目前進度：M1（2024 年總統與立委，從縣市到投票所）。規格見 [SPEC.md](SPEC.md)，資料現況見 [docs/DATA_SOURCES.md](docs/DATA_SOURCES.md)。

## 開發

需要 [uv](https://docs.astral.sh/uv/)、curl 與 Node.js 22 以上。

```bash
uv sync
uv run pytest
uv run python -m pipeline.fetch.download   # 約 110 MB
uv run python -m pipeline.parse.cec_2024
uv run python -m pipeline.publish.web_2024 # 先驗證，通過才產生網站資料
npm ci
npm run check
npm run dev
```
