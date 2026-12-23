# 決策紀錄

## D001 原始檔不進 git，只留 manifest
- 決定：`data/raw/` 只提交 `manifest.json`，內含網址、下載時間、大小與 SHA-256。
- 理由：`votedata.zip` 為 110 MB，超過 GitHub 單檔 100 MB 上限。
- 替代方案：Git LFS。會增加費用與下載流程，暫不採用。

## D002 官方檔案更新時停下來
- 決定：雜湊與 manifest 不符時，下載器回報錯誤，不自動更新 manifest。
- 理由：官方會原地覆蓋同一網址的檔案，靜默更新會讓舊結果無法重現。
- 替代方案：自動接受新版。

## D003 盤點程式只用標準函式庫
- 決定：M0 不安裝 Polars、DuckDB、GeoPandas，到 M1 用到時再加。
- 理由：掃描全部 156 個資料夾約 20 秒，已經夠快。

## D004 JavaScript 工具鏈延到第一支 TypeScript 程式出現時
- 決定：T01 的 CI 只檢查 Python；TypeScript 的 lint、型別檢查與 Vitest 在 M1 的 T05 加入。
- 理由：目前沒有 TypeScript 程式可檢查。
- 替代方案：先放空白設定，但無法驗證設定是否正確。
