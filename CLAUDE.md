# 工作規則
- 先讀 SPEC.md 和 docs/DECISIONS.md，再開始任務。
- 一次只做一個 T 編號，完成後跑全部測試。
- 不得編造資料、網址、票數或法條。找不到就回報。
- 不得為了通過測試而修改官方數字或預期結果。
- data/raw/ 只讀。
- 成品不得呼叫任何 AI 或 LLM 服務。
- 重要取捨寫進 docs/DECISIONS.md：決定、理由、替代方案。
- 若 SPEC 與實際資料衝突，以資料為準，先回報再修改 SPEC。

# 常用指令
- 安裝：`uv sync`
- 檢查：`uv run ruff check . && uv run ruff format --check . && uv run pytest`
- 下載原始檔：`uv run python -m pipeline.fetch.download`（寫入 data/raw/ 與 manifest.json）
- 盤點票數檔：`uv run python -m pipeline.fetch.profile`（產生 docs/cec_inventory.csv）
- 資料陷阱先看 docs/DATA_SOURCES.md 與 data/known_issues.yaml
