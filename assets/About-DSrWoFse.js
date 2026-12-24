import{F as e,I as t,L as n,R as r,V as i,at as a,ot as o,st as s}from"./index-IBlRy6Tg.js";var c=s(),l=e=>e.split(`**`).map((e,t)=>({text:e,bold:t%2==1})).filter(e=>e.text),u=r(),d={elections:`選舉`,contests:`選舉區`,candidates:`候選人`,list_candidates:`不分區名單`,parties:`政黨`,areas:`縣市與鄉鎮市區`,villages:`村里`,stations:`投票所`,station_turnout:`投票所的投票數與選舉人數`,station_results:`投票所的得票`,station_villages:`投票所服務的村里`,unknown_chars:`無法確認的罕用字`,area_candidates:`2010 年村里長（五都以外）與鄉鎮市民代表候選人`,area_turnout:`同上，各地區的投票數`,crosswalk:`相鄰兩次選舉的村里對應`,crosswalk_latest:`各年村里對應到 2024 年（2026 年是往回對應）`,review:`無法換算的村里`,seats:`2008 至 2024 年立委席次`,population:`對應表使用的村里人口`},f=function(e){let t=e.split(`
`),n=[];for(let e of t.slice(t.findIndex(e=>e.startsWith(`## `)))){let t=n.at(-1);e.startsWith(`## `)?n.push({kind:`heading`,text:e.slice(3)}):e.startsWith(`- `)?t?.kind===`list`?t.items.push(l(e.slice(2))):n.push({kind:`list`,items:[l(e.slice(2))]}):e.trim()&&n.push({kind:`text`,spans:l(e)})}return n}(`# 方法說明

這份文件同時是網站「資料與方法」頁的內容。詳細取捨與替代方案見 docs/DECISIONS.md。

## 得票數字

- 得票來自中央選舉委員會「選舉資料庫」的投票所資料。網站上每個數字都由投票所逐層加總，每一列都能查回原始檔名與列號。
- 每次建置都重新檢查：候選人票數合計等於有效票、有效票加無效票等於投票數、投票數不超過選舉人數。
- 縣市與全國合計另和中選會網站逐一核對，誤差必須是 0，否則不發布。村里長選舉沒有網站資料可核對，只做檔案內部檢查。
- 中選會是兩份資料的共同源頭，所以這樣的核對抓得到整理錯誤，抓不到源頭的錯誤。
- 原始檔有矛盾時不改數字，處理方式登記在下載檔的 known_issues.yaml。

## 不顯示得票率的情形

- **合併計票**：投票所合併多個村里時，票無法拆回各村里，這些村里只標示「與其他村里合併計票」。
- **票數太少**：原住民選舉的有效票少於 10 張時不顯示，避免讓人推測個別選民的選擇。10 張是本網站自訂的門檻，沒有官方依據。
- **沒有資料**：缺少的資料留空，不補 0，也不推測。

## 2009 與 2010 年

- 17 個縣市在 2009 年 12 月 5 日投票，五都在 2010 年 11 月 27 日投票。網站合成一屆顯示，全國合計是兩次相加。
- 當時的檔案使用中選會自訂的行政區代碼，本網站依名稱轉成戶政代碼，並用官方附的代碼核對。

## 2026 年

- 中選會的開放資料檔還沒有 2026 年。縣市長與議員的票數來自另一個專案整理的中選會檔案，其他選舉、行政區代碼與當選註記來自中選會選舉資料庫網站。
- 縣市長與議員的每個投票所、每位候選人都和網站比對過，只有臺北市長第 929 投開票所不同（4 號與 5 號的票互換），已改用網站的數字。
- 鄉鎮市長的票數來自網站，204 個選舉的合計都和同一專案的地圖資料相同。代表與村里長只核對網站各層合計，沒有獨立來源。
- 開放資料檔更新後會重新核對。

## 村里怎麼跨年比較

村里會合併、分割、改名，不能只看名稱。本網站先建立相鄰兩次選舉的對應，再逐段相乘，換算到 2024 年的村里範圍。

- **代碼與名稱都相同**：視為同一里。因為沒有逐年界圖可核對，信心最高只到「中」。
- **整里合併或改名**：依公告或報導對應，票數直接加總。
- **一里分成數里**：依調整當月的戶籍人口分配；2014 年以前沒有逐里人口，改用下一次選舉的選舉人數。
- **2024 年之後分出來的里**：2026 年的票併回原來的里。和鄰里互相重組的 24 個里不換算。
- **查不到流向**：列為待審，不換算，也不拿同名的里代替。

依人口分配，等於假設舊里內各處的投票傾向相同。這無法檢驗，所以換算值都會標示，不能當成實際開票結果。

## 地圖界線

- 來源是內政部國土測繪中心 2026 年 11 月 26 日版的村里界圖。它不是投票當時的界線，所以要先還原成 2024 年選舉時的村里。
- 2024 年之後從一個里分出來的新里，併回原來的里。判斷方式是和 2021 年版界圖比對重疊面積。
- 2026 年的地圖直接用這份界圖，不需要還原。
- 有 25 個里在 2024 年之後與鄰里互相重組，無法還原，只列在表格，不畫在地圖上。
- 有 149 個里的邊界和 2021 年版平均相差超過 25 公尺，卻查不到調整紀錄。這些里照樣畫出，並在該里的頁面提醒。
- 更早的年份依村里對應表組合圖形：當年的里剛好等於一個或數個 2024 年的里時才畫出；里界曾經調整、只涵蓋一部分的不畫。
- 為了讓本島看得清楚，地圖沒有畫出東沙島、太平島與釣魚臺列嶼。
- 投票所沒有官方座標，所以只列名稱與地址，不標在地圖上。

## 選制實驗室

- 現行制度依《公職人員選舉罷免法》第 67 條計算，2008 至 2024 年五屆的席次都能完全重現。
- 聯立制在台灣沒有法律可依循，以下是本網站的假設：原住民 6 席不參與補償；無黨籍與未達門檻的政黨保留區域席次，並先從總額扣除。
- 實驗室只回答「選票不變、規則改變」時席次如何變化。實際換制度時，政黨提名與選民投票都會改變，所以結果不是預測。

## 選區重畫

- 使用 2024 年區域立委的選票，各縣市席次不變。
- 每區必須連續，人口偏差必須在設定的上限內，才能匯出為有效選區圖。法律沒有訂偏差上限，預設的 ±15% 可以調整。
- 人口是 2024 年 1 月戶籍人口扣除原住民，和當年劃分選區時的基準月不同。
- 自動產生的選區圖不是所有可能的圖，也不是機會均等的抽樣。某個結果少見，不代表它不當。

## 中立原則

- 政黨顏色固定，順序依得票數排列，不預設任何政黨。
- 國民黨、民進黨、民眾黨、無黨籍以外的政黨共用一個顏色，請看文字與表格分辨。
- 網站不做選舉預測。數字都由固定的程式算出，網站執行時不呼叫人工智慧服務。
`),p=new Intl.NumberFormat(`zh-TW`),m=e=>e===`crosswalk`?`跨年份：村里對應、立委席次、村里人口`:o(Number(e)),h=({spans:e})=>e.map(e=>e.bold?u.jsx(`strong`,{children:e.text},e.text):e.text);function g({pack:e,kind:t}){let{file:n,bytes:r}=e.files[t],i={csv:`CSV`,parquet:`Parquet`}[t];return u.jsxs(`a`,{href:`./data/download/${n}`,download:!0,"aria-label":`下載 ${m(e.id)} ${i}，${(r/1e6).toFixed(1)} MB`,children:[i,` `,(r/1e6).toFixed(1),` MB`]})}function _(){t(`資料與方法｜台灣選舉資料平台`);let[r,o]=c.useState(``),s=i(`download/index.json`,o),l=[...new Set(s?.fields.map(([e])=>e))];return u.jsxs(`div`,{className:`app`,children:[u.jsx(e,{page:`about`,subtitle:`下載整理後的資料，查看數字怎麼算出來`}),u.jsxs(`main`,{className:`about`,children:[u.jsxs(`section`,{children:[u.jsx(`h2`,{children:`資料下載`}),r&&u.jsx(`p`,{role:`alert`,children:r}),!s&&!r&&u.jsx(`p`,{children:`載入中…`}),s&&u.jsxs(u.Fragment,{children:[u.jsxs(`p`,{children:[`每個壓縮檔都附來源、授權、欄位說明與已知問題。資料版本 `,u.jsx(`b`,{children:s.version}),`，引用時請一併註明。`]}),u.jsx(n,{label:`下載檔案`,children:u.jsxs(`table`,{children:[u.jsx(`thead`,{children:u.jsxs(`tr`,{children:[u.jsx(`th`,{scope:`col`,children:`內容`}),u.jsx(`th`,{scope:`col`,children:`試算表用`}),u.jsx(`th`,{scope:`col`,children:`程式分析用`})]})}),u.jsx(`tbody`,{children:s.packs.map(e=>u.jsxs(`tr`,{children:[u.jsx(`th`,{scope:`row`,children:m(e.id)}),u.jsx(`td`,{children:u.jsx(g,{pack:e,kind:`csv`})}),u.jsx(`td`,{children:u.jsx(g,{pack:e,kind:`parquet`})})]},e.id))})]})}),u.jsxs(`ul`,{className:`plain`,children:[u.jsx(`li`,{children:`用試算表開啟時，請把代碼欄設成文字，否則開頭的 0 會消失。`}),u.jsx(`li`,{children:`空白表示沒有資料，不是 0。`}),u.jsx(`li`,{children:`投票所編號每次選舉都可能重編，不可跨年比對。`}),u.jsx(`li`,{children:`不含地圖界線檔。`})]}),u.jsx(`h3`,{children:`來源與授權`}),u.jsx(`ul`,{className:`plain`,children:s.sources.map(e=>u.jsxs(`li`,{children:[e.org,u.jsx(`a`,{href:e.url,children:e.title}),`，`,e.date,` 下載`]},e.url))}),u.jsxs(`p`,{children:[`原始資料依`,u.jsx(`a`,{href:`https://data.gov.tw/license`,children:`政府資料開放授權條款第 1 版`}),`釋出，再利用時須標示原提供機關。村里對應表是本網站查證整理的成果，依`,u.jsx(`a`,{href:`https://creativecommons.org/licenses/by/4.0/deed.zh-hant`,children:`創用 CC 姓名標示 4.0`}),`釋出，使用時請標示「台灣選舉資料平台村里對應表」。本網站的整理不代表原提供機關的立場。`]}),u.jsxs(`details`,{children:[u.jsx(`summary`,{children:`檔案的 SHA-256，用來確認下載完整`}),u.jsx(`ul`,{className:`hashes`,children:s.packs.flatMap(e=>Object.values(e.files).map(e=>u.jsxs(`li`,{children:[e.file,u.jsx(`code`,{children:e.sha256})]},e.file)))})]})]})]}),s&&u.jsxs(`section`,{children:[u.jsx(`h2`,{children:`欄位說明`}),l.map(e=>u.jsxs(`details`,{children:[u.jsxs(`summary`,{children:[d[e],` `,u.jsx(`code`,{children:e})]}),u.jsx(`dl`,{className:`fields`,children:s.fields.filter(([t])=>t===e).map(([,e,t])=>u.jsxs(`div`,{children:[u.jsx(`dt`,{children:u.jsx(`code`,{children:e})}),u.jsx(`dd`,{children:t})]},e))})]},e))]}),u.jsxs(`section`,{children:[u.jsx(`h2`,{children:`方法說明`}),f.map((e,t)=>{let n=`${t}`;return e.kind===`heading`?u.jsx(`h3`,{children:e.text},n):e.kind===`text`?u.jsx(`p`,{children:u.jsx(h,{spans:e.spans})},n):u.jsx(`ul`,{className:`plain`,children:e.items.map(e=>u.jsx(`li`,{children:u.jsx(h,{spans:e})},e[0]?.text))},n)}),s&&u.jsxs(u.Fragment,{children:[u.jsx(`h3`,{children:`各年村里能換算到 2024 年的數量`}),u.jsx(n,{label:`各年村里換算數量`,children:u.jsxs(`table`,{children:[u.jsx(`thead`,{children:u.jsxs(`tr`,{children:[u.jsx(`th`,{scope:`col`,children:`年份`}),u.jsx(`th`,{scope:`col`,children:`村里數`}),u.jsx(`th`,{scope:`col`,children:`可換算`}),u.jsx(`th`,{scope:`col`,children:`無法換算`})]})}),u.jsx(`tbody`,{children:s.coverage.map(e=>u.jsxs(`tr`,{children:[u.jsx(`th`,{scope:`row`,children:a(e.year)}),u.jsx(`td`,{children:p.format(e.villages)}),u.jsx(`td`,{children:p.format(e.converted)}),u.jsx(`td`,{children:p.format(e.villages-e.converted)})]},e.year))})]})})]})]})]})]})}export{_ as About};