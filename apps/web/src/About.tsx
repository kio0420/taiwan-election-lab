import { useState } from "react";
import methodology from "../../../docs/METHODOLOGY.md?raw";
import { useData } from "./data";
import { Header } from "./Header";
import { parseMarkdown, type Span } from "./markdown";
import { yearLabel, yearName } from "./model";
import { useTitle } from "./page";
import { Scroll } from "./Scroll";

interface File {
  file: string;
  bytes: number;
  sha256: string;
}
interface Pack {
  id: string;
  rows: Record<string, number>;
  files: { csv: File; parquet: File };
}
interface Index {
  version: string;
  sources: { org: string; title: string; url: string; date: string }[];
  packs: Pack[];
  fields: [table: string, column: string, description: string][];
  coverage: { year: number; villages: number; converted: number }[];
}

const TABLES: Record<string, string> = {
  elections: "選舉",
  contests: "選舉區",
  candidates: "候選人",
  list_candidates: "不分區名單",
  parties: "政黨",
  areas: "縣市與鄉鎮市區",
  villages: "村里",
  stations: "投票所",
  station_turnout: "投票所的投票數與選舉人數",
  station_results: "投票所的得票",
  station_villages: "投票所服務的村里",
  unknown_chars: "無法確認的罕用字",
  area_candidates: "2010 年村里長（五都以外）與鄉鎮市民代表候選人",
  area_turnout: "同上，各地區的投票數",
  crosswalk: "相鄰兩次選舉的村里對應",
  crosswalk_latest: "各年村里對應到 2024 年（2026 年是往回對應）",
  review: "無法換算的村里",
  seats: "2008 至 2024 年立委席次",
  population: "對應表使用的村里人口",
};
const BLOCKS = parseMarkdown(methodology);
const int = new Intl.NumberFormat("zh-TW");
const packName = (id: string) =>
  id === "crosswalk" ? "跨年份：村里對應、立委席次、村里人口" : yearName(Number(id));

const Text = ({ spans }: { spans: Span[] }) =>
  spans.map((s) => (s.bold ? <strong key={s.text}>{s.text}</strong> : s.text));

function Download({ pack, kind }: { pack: Pack; kind: "csv" | "parquet" }) {
  const { file, bytes } = pack.files[kind];
  const format = { csv: "CSV", parquet: "Parquet" }[kind];
  return (
    <a
      href={`${import.meta.env.BASE_URL}data/download/${file}`}
      download
      aria-label={`下載 ${packName(pack.id)} ${format}，${(bytes / 1e6).toFixed(1)} MB`}
    >
      {format} {(bytes / 1e6).toFixed(1)} MB
    </a>
  );
}

/** 資料下載、欄位說明與方法說明。 */
export function About() {
  useTitle("資料與方法｜台灣選舉資料平台");
  const [error, setError] = useState("");
  const index = useData<Index>("download/index.json", setError);
  const tables = [...new Set(index?.fields.map(([t]) => t))];
  return (
    <div className="app">
      <Header page="about" subtitle="下載整理後的資料，查看數字怎麼算出來" />
      <main className="about">
        <section>
          <h2>資料下載</h2>
          {error && <p role="alert">{error}</p>}
          {!index && !error && <p>載入中…</p>}
          {index && (
            <>
              <p>
                每個壓縮檔都附來源、授權、欄位說明與已知問題。資料版本 <b>{index.version}</b>
                ，引用時請一併註明。
              </p>
              <Scroll label="下載檔案">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">內容</th>
                      <th scope="col">試算表用</th>
                      <th scope="col">程式分析用</th>
                    </tr>
                  </thead>
                  <tbody>
                    {index.packs.map((p) => (
                      <tr key={p.id}>
                        <th scope="row">{packName(p.id)}</th>
                        <td>
                          <Download pack={p} kind="csv" />
                        </td>
                        <td>
                          <Download pack={p} kind="parquet" />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Scroll>
              <ul className="plain">
                <li>用試算表開啟時，請把代碼欄設成文字，否則開頭的 0 會消失。</li>
                <li>空白表示沒有資料，不是 0。</li>
                <li>投票所編號每次選舉都可能重編，不可跨年比對。</li>
                <li>不含地圖界線檔。</li>
              </ul>
              <h3>來源與授權</h3>
              <ul className="plain">
                {index.sources.map((s) => (
                  <li key={s.url}>
                    {s.org}
                    <a href={s.url}>{s.title}</a>，{s.date} 下載
                  </li>
                ))}
              </ul>
              <p>
                原始資料依<a href="https://data.gov.tw/license">政府資料開放授權條款第 1 版</a>
                釋出，再利用時須標示原提供機關。村里對應表是本網站查證整理的成果，依
                <a href="https://creativecommons.org/licenses/by/4.0/deed.zh-hant">
                  創用 CC 姓名標示 4.0
                </a>
                釋出，使用時請標示「台灣選舉資料平台村里對應表」。本網站的整理不代表原提供機關的立場。
              </p>
              <details>
                <summary>檔案的 SHA-256，用來確認下載完整</summary>
                <ul className="hashes">
                  {index.packs.flatMap((p) =>
                    Object.values(p.files).map((f) => (
                      <li key={f.file}>
                        {f.file}
                        <code>{f.sha256}</code>
                      </li>
                    )),
                  )}
                </ul>
              </details>
            </>
          )}
        </section>

        {index && (
          <section>
            <h2>欄位說明</h2>
            {tables.map((t) => (
              <details key={t}>
                <summary>
                  {TABLES[t]} <code>{t}</code>
                </summary>
                <dl className="fields">
                  {index.fields
                    .filter(([table]) => table === t)
                    .map(([, column, text]) => (
                      <div key={column}>
                        <dt>
                          <code>{column}</code>
                        </dt>
                        <dd>{text}</dd>
                      </div>
                    ))}
                </dl>
              </details>
            ))}
          </section>
        )}

        <section>
          <h2>方法說明</h2>
          {BLOCKS.map((b, i) => {
            const key = `${i}`;
            if (b.kind === "heading") return <h3 key={key}>{b.text}</h3>;
            if (b.kind === "text")
              return (
                <p key={key}>
                  <Text spans={b.spans} />
                </p>
              );
            return (
              <ul key={key} className="plain">
                {b.items.map((item) => (
                  <li key={item[0]?.text}>
                    <Text spans={item} />
                  </li>
                ))}
              </ul>
            );
          })}
          {index && (
            <>
              <h3>各年村里能換算到 2024 年的數量</h3>
              <Scroll label="各年村里換算數量">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">年份</th>
                      <th scope="col">村里數</th>
                      <th scope="col">可換算</th>
                      <th scope="col">無法換算</th>
                    </tr>
                  </thead>
                  <tbody>
                    {index.coverage.map((c) => (
                      <tr key={c.year}>
                        <th scope="row">{yearLabel(c.year)}</th>
                        <td>{int.format(c.villages)}</td>
                        <td>{int.format(c.converted)}</td>
                        <td>{int.format(c.villages - c.converted)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Scroll>
            </>
          )}
        </section>
      </main>
    </div>
  );
}
