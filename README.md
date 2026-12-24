# 台灣選舉資料平台＋選制實驗室

查自己家這個里從 2009 年到現在怎麼投票，也可以換一套選舉規則，看同一批選票會選出什麼結果。

資料來自中央選舉委員會的投票所得票，每個數字都能查回原始檔。所有結果都由公開資料和固定規則算出，網站不做選舉預測，執行時也不呼叫人工智慧服務。

**[開啟網站](https://kio0420.github.io/taiwan-election-lab/)**

![全國地圖：各縣市的領先政黨與差距，右側是候選人得票與縣市表格](docs/images/map.png)

## 可以做什麼

**看地圖**：九次選舉（2009／2010 至 2026 年）的總統、立委、縣市長、議員與鄉鎮市長，從全國一路看到投票所。也可以把兩次選舉並排，直接看差距。

![並排比較 2012 與 2016 年總統選舉的投票率](docs/images/compare.png)

**看一個里的歷史**：里界改過的年份，會換算到 2024 年的範圍並清楚標示。無法可靠換算的，就不顯示。

<img src="docs/images/village.png" alt="手機上的村里檔案頁：歷屆得票率折線圖與表格" width="300">

**換一種選制**：調整政黨票門檻、不分區席次、分配公式，或改成聯立制，立即看到席次變化與計算過程。

![選制實驗室：以 2020 年立委選票試算聯立制](docs/images/lab.png)

**重畫選區**：把村里重新分到各選區，網站會檢查連續性與人口偏差。也能自動產生一批選區圖，看現行選區落在哪裡。

![選區重畫：臺中市 8 個選區](docs/images/redraw.png)

**下載資料**：清理後的 CSV 與 Parquet，附欄位說明、來源、授權聲明與已知問題。

## 使用前請知道

- 每次建置都把投票所加總和中選會網站核對，誤差必須是 0 才會發布。村里長選舉沒有網站資料可核對，只做檔案內部檢查。
- 地圖用的是內政部 2026 年版村里界圖，2024 年以前的村里是由它還原的，不是當年的官方界線。2024 年有 25 個里因選後重組而無法分開，只列在表格；越早的年份缺得越多。
- 換算到 2024 年範圍的數字是估計，不是當年實際開票結果。2009／2010 年有 233 個里無法換算，其中 108 個在嘉義市。
- 選制實驗室假設選票不變。實際換制度時，政黨提名與選民投票都會改變。
- 2026 年的縣市長與議員票數來自[選舉地圖專案](https://github.com/kio0420/kioo)，已和中選會網站逐投票所核對；其他 2026 年的資料取自該網站。中選會更新資料檔後會重新核對。

詳細做法見[方法說明](docs/METHODOLOGY.md)，資料現況見[資料來源](docs/DATA_SOURCES.md)，每個取捨的理由見[決策紀錄](docs/DECISIONS.md)。

## 在自己的電腦執行

需要 [uv](https://docs.astral.sh/uv/)、curl 與 Node.js 22 以上，以及約 2 GB 磁碟空間。

```bash
uv sync
uv run python -m pipeline.fetch.download       # 下載原始檔，約 240 MB
uv run python -m pipeline.parse.cec            # 清理九次選舉；可只指定年份，例如 2022
uv run python -m pipeline.publish.legislative  # 立委席次
uv run python -m pipeline.crosswalk.population # 逐里人口
uv run python -m pipeline.crosswalk.build      # 村里對應表
uv run python -m pipeline.publish.web          # 先驗證，全部通過才產生網站資料
npm ci
npm run dev
```

原始檔下載後會核對 SHA-256。官方檔案有更新時程式會停下來，不會默默換成新版。

## 檢查

```bash
uv run ruff check . && uv run pytest
npm run check                      # 格式、型別與測試
npm run build
npm run audit -w apps/web          # 無障礙、鍵盤、載入大小；要先有網站資料
npm run screenshots -w apps/web    # 重新產生示範圖
```

最後兩項需要瀏覽器，第一次使用前先執行 `npx playwright install chromium`。

## 更新界圖

整理好的界圖放在 `data/published/boundary/`，一般使用不需要重做。要換成新版時，把官方 ZIP 放進 `data/raw/boundary/`，
更新 `pipeline/boundary.py` 開頭的檔名與 SHA-256，再執行：

```bash
uv run --group boundary python -m pipeline.boundary
```

`merges.csv` 列出每個合併還原的里和依據，`unsure.csv` 列出邊界明顯不同但查不到紀錄的里。

## 補齊村里對應

無法確定流向的村里列在 [`review.csv`](data/published/crosswalk/review.csv)，歡迎提供公告或戶政資料。2014 年以後的可以用審查頁填寫：

1. 執行 `uv run python -m pipeline.crosswalk.review`，用瀏覽器開啟 `data/published/crosswalk/review.html`。
2. 填寫後匯出，存成 `data/crosswalk_manual.csv`。每筆都要附依據。
3. 重跑 `pipeline.crosswalk.build` 與 `pipeline.crosswalk.check`。

## 目錄

| 位置 | 內容 |
|---|---|
| `pipeline/` | 下載、清理、驗證、村里對應與發布（Python） |
| `packages/electoral-engine/` | 席次分配、選區檢查與自動產生選區圖（TypeScript，可單獨使用） |
| `apps/web/` | 網站（React、MapLibre） |
| `data/` | 對應依據、已知問題與原始檔清單；原始檔本身不進 git |
| `docs/` | 方法、資料來源、欄位說明與決策紀錄 |

## 發布網站

`scripts/publish-site.sh` 會先跑完所有檢查，再把網站推到 `gh-pages` 分支。沒有 `LICENSE` 或有未提交的修改時，它會拒絕執行。

免費帳號的 GitHub Pages 只支援公開的 repo，發布前要先把 repo 改為公開。第一次發布後，到 GitHub 的 Settings → Pages，把來源設成 `gh-pages` 分支的根目錄。

## 資料來源與授權

- 得票：[中央選舉委員會選舉資料庫](https://data.gov.tw/dataset/13119)
- 2026 年得票：[選舉地圖專案](https://github.com/kio0420/kioo)與[中選會選舉資料庫網站](https://db.cec.gov.tw/)
- 人口：[內政部戶政司村里戶數、單一年齡人口](https://data.gov.tw/dataset/77132)、[現住人口數按性別及原住民身分分](https://data.gov.tw/dataset/77145)
- 界線：[內政部國土測繪中心村里界圖](https://data.gov.tw/dataset/7438)，2026-11-26 版，本專案簡化後使用，並還原出 2024 年的村里

以上資料依[政府資料開放授權條款第 1 版](https://data.gov.tw/license)使用，本專案的整理不代表原提供機關的立場。

程式碼與文件採 [MIT](LICENSE) 授權，村里對應表採 [CC BY 4.0](LICENSES/CC-BY-4.0.txt)。各檔案的授權範圍與標示方式見 [LICENSES](LICENSES/README.md)。
