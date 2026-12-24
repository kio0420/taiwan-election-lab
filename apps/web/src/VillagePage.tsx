import { useCallback, useEffect, useMemo, useState } from "react";
import { LineChart, type Series } from "./Chart";
import { useData } from "./data";
import { Header } from "./Header";
import { type Meta, toHash, yearLabel } from "./model";
import { useTitle } from "./page";
import { partyColor, partyShort } from "./parties";
import {
  CONTESTS,
  LATEST,
  type Level,
  METHOD,
  nature,
  parseVillage,
  pctOf,
  QUALITY,
  ran,
  rankParties,
  rowOf,
  signed,
  type Town,
  toVillageHash,
  turnoutOf,
  type VillageData,
  type VillageView,
  yearsOf,
} from "./profile";
import { Scroll } from "./Scroll";
import { Search } from "./Search";

const NATIONAL_TURNOUT = "#5b4a8a";
const LOCAL_TURNOUT = "#b8651b";
const LEVELS: [Level, string][] = [
  ["town", "鄉鎮市區"],
  ["county", "縣市"],
  ["nation", "全國"],
];
const int = new Intl.NumberFormat("zh-TW", { maximumFractionDigits: 0 });
const mapHash = (year: number, contest: string, area: string) =>
  toHash({ year, contest, metric: "leader", party: 0, area, dots: false, year2: 0, contest2: "" });

/** 圖上最多畫四條線：有固定顏色的政黨，加上得票最高的一個其他政黨。其餘看表格。 */
function charted(ranked: number[]): number[] {
  const fixed = ranked.filter((p) => [1, 16, 350, 999].includes(p));
  const other = ranked.find((p) => !fixed.includes(p));
  return ranked.filter((p) => fixed.includes(p) || p === other).slice(0, 4);
}

export function VillagePage() {
  const [view, setView] = useState(() => parseVillage(location.hash));
  const [error, setError] = useState("");
  useEffect(() => {
    const read = () => setView(parseVillage(location.hash));
    addEventListener("hashchange", read);
    return () => removeEventListener("hashchange", read);
  }, []);
  const change = useCallback((patch: Partial<VillageView>) => {
    location.hash = toVillageHash({ ...parseVillage(location.hash), ...patch });
  }, []);
  const meta = useData<Meta>(`${LATEST}/meta.json`, setError);
  const known = meta?.areas[view.code.slice(0, 8)];
  const town = useData<Town>(known ? `profile/${view.code.slice(0, 8)}.json` : null, setError);
  const village = town?.villages[view.code];
  useTitle(`${village?.name ?? "村里"}歷年選舉｜村里檔案`);

  if (error)
    return (
      <main className="message">
        <p>{error}</p>
        <button type="button" onClick={() => location.reload()}>
          重新載入
        </button>
      </main>
    );
  if (!meta) return <main className="message">載入中…</main>;
  const pick = (code: string) => {
    location.hash =
      code.length === 11
        ? toVillageHash({ ...view, code })
        : mapHash(LATEST, "president", code).slice(1);
  };
  return (
    <div className="app">
      <Header page="village" subtitle="2009 至 2026 年，依 2024 年的村里範圍">
        <Search meta={meta} onPick={pick} onError={setError} />
      </Header>
      {town && village ? (
        <Profile
          key={view.code}
          meta={meta}
          town={town}
          village={village}
          view={view}
          change={change}
        />
      ) : (
        <main className="message">
          {!known || town ? "找不到這個村里，請用上方搜尋。" : "載入中…"}
        </main>
      )}
      <footer>
        得票：中央選舉委員會<a href="https://data.gov.tw/dataset/13119">選舉資料庫</a>
        ；人口：內政部戶政司<a href="https://data.gov.tw/dataset/77132">村里人口統計</a>
        ，依政府資料開放授權條款第 1 版使用。里界變動依據見各筆紀錄。
      </footer>
    </div>
  );
}

function Profile({
  meta,
  town,
  village,
  view,
  change,
}: {
  meta: Meta;
  town: Town;
  village: VillageData;
  view: VillageView;
  change: (patch: Partial<VillageView>) => void;
}) {
  const { code } = view;
  const county = code.slice(0, 5);
  const choices = Object.keys(CONTESTS).filter((c) =>
    Object.values(village.years).some((y) => y.r?.[c]),
  );
  const contest = choices.includes(view.contest) ? view.contest : (choices[0] ?? "president");
  const years = yearsOf(town, contest);
  const year = years.includes(view.year)
    ? view.year
    : (years.findLast((y) => rowOf(village, y, contest)) ?? years.at(-1) ?? LATEST);
  const ranked = useMemo(() => rankParties(town, village, contest), [town, village, contest]);
  const name = (p: number) => partyShort(p, town.parties);

  const shares: Series[] = charted(ranked).map((party) => ({
    name: name(party),
    color: partyColor(party),
    points: years.flatMap((y) => {
      const row = rowOf(village, y, contest);
      return row && ran(town, y, contest, party)
        ? [{ year: y, value: pctOf(row, party), converted: village.years[y]?.s === "converted" }]
        : [];
    }),
  }));
  const turnouts: Series[] = (
    [
      ["president", "總統", NATIONAL_TURNOUT],
      ["mayor", "縣市長", LOCAL_TURNOUT],
    ] as const
  ).map(([kind, label, color]) => ({
    name: label,
    color,
    points: yearsOf(town, kind).flatMap((y) => {
      const row = rowOf(village, y, kind);
      return row
        ? [{ year: y, value: turnoutOf(row), converted: village.years[y]?.s === "converted" }]
        : [];
    }),
  }));
  const shown = ranked.slice(0, 5);
  const allYears = Object.keys(village.years).map(Number).sort();
  const converted = allYears.filter((y) => village.years[y]?.s === "converted");
  const summed = converted.every((y) => village.years[y]?.from?.every(([, w]) => w === 1));
  const unresolved = allYears.filter((y) => village.years[y]?.s === "unresolved");
  const doubtful = allYears.filter((y) => {
    const e = village.years[y];
    return e?.s === "same" && e.q === "low";
  });

  return (
    <main className="profile">
      <nav aria-label="所在地區">
        <a href={mapHash(LATEST, "president", county)}>{meta.areas[county]}</a>
        <a href={mapHash(LATEST, "president", code.slice(0, 8))}>{meta.areas[code.slice(0, 8)]}</a>
      </nav>
      <h2>{village.name}</h2>
      {converted.length > 0 && (
        <p className="callout">
          <strong>{converted.map(yearLabel).join("、")} 年的資料是換算值。</strong>
          {summed
            ? "2024 年的這個里，在那幾年分屬幾個里；數字是各里開票結果的加總。"
            : "里界有調整，數字是把當時各里的票依人口或選舉人數比例換算到 2024 年的範圍，不是該里實際開出的票。"}
        </p>
      )}
      {unresolved.length > 0 && (
        <p className="callout">
          <strong>{unresolved.map(yearLabel).join("、")} 年的資料無法換算，不顯示。</strong>
          里界有調整，但現有資料無法確定選票該怎麼分。
        </p>
      )}
      {doubtful.length > 0 && (
        <p className="callout">
          <strong>{doubtful.map(yearLabel).join("、")} 年的範圍可能與 2024 年不同。</strong>
          里的代碼與名稱相同，但公告提到里界調整，或人口、選舉人數變動較大。
        </p>
      )}

      <label className="pick">
        選舉
        <select
          id="contest"
          value={contest}
          onChange={(e) => change({ contest: e.target.value, year: 0 })}
        >
          {choices.map((c) => (
            <option key={c} value={c}>
              {CONTESTS[c]}
            </option>
          ))}
        </select>
      </label>

      <section>
        <h3>歷屆得票率</h3>
        {shares.some((s) => s.points.length) ? (
          <LineChart title={`${CONTESTS[contest]}得票率`} years={years} series={shares} zero />
        ) : (
          <p className="reason">這項選舉沒有可顯示的資料。</p>
        )}
        <Scroll label="歷屆得票率">
          <table>
            <thead>
              <tr>
                <th scope="col">年份</th>
                {shown.map((p) => (
                  <th key={p} scope="col">
                    <i className="swatch" style={{ background: partyColor(p) }} />
                    {name(p)}
                  </th>
                ))}
                <th scope="col">有效票</th>
                <th scope="col">資料性質</th>
              </tr>
            </thead>
            <tbody>
              {years.map((y) => {
                const row = rowOf(village, y, contest);
                const about = village.years[y]?.s === "converted";
                return (
                  <tr key={y}>
                    <th scope="row">{yearLabel(y)}</th>
                    {shown.map((p) => (
                      <td key={p} className="n">
                        {!row
                          ? "—"
                          : ran(town, y, contest, p)
                            ? `${pctOf(row, p).toFixed(1)}%`
                            : "未參選"}
                      </td>
                    ))}
                    <td className="n">
                      {row ? `${about ? "約 " : ""}${int.format(row[2])}` : "—"}
                    </td>
                    <td className="kind">{nature(village.years[y], contest) || "實際開票"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Scroll>
        <p className="note">
          同黨候選人的票合計。空心點是換算值。
          {ranked.length > shown.length && `另有 ${ranked.length - shown.length} 個政黨未列出。`}
          原住民選舉多與其他村里合併計票，不列入本頁。
        </p>
      </section>

      <section>
        <h3>歷屆投票率</h3>
        <LineChart title="投票率" years={allYears} series={turnouts} zero={false} />
        <Scroll label="歷屆投票率">
          <table>
            <thead>
              <tr>
                <th scope="col">年份</th>
                <th scope="col">選舉</th>
                <th scope="col">投票率</th>
                <th scope="col">資料性質</th>
              </tr>
            </thead>
            <tbody>
              {allYears.map((y) => {
                const kind = y % 4 === 0 ? "president" : "mayor";
                const row = rowOf(village, y, kind);
                return (
                  <tr key={y}>
                    <th scope="row">{yearLabel(y)}</th>
                    <td>{CONTESTS[kind]}</td>
                    <td className="n">{row ? `${turnoutOf(row).toFixed(1)}%` : "—"}</td>
                    <td className="kind">{nature(village.years[y], kind) || "實際開票"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Scroll>
      </section>

      <label className="pick">
        以下兩張表的年份
        <select id="year" value={year} onChange={(e) => change({ year: Number(e.target.value) })}>
          {years.map((y) => (
            <option key={y} value={y}>
              {yearLabel(y)}
            </option>
          ))}
        </select>
      </label>
      <Gap town={town} village={village} year={year} contest={contest} meta={meta} code={code} />
      <Ballots town={town} village={village} year={year} />

      <section>
        <h3>里界變動紀錄</h3>
        {village.log.length ? (
          <ul className="log">
            {village.log.map((l) => (
              <li key={`${l.y[0]}-${l.from}-${l.to}`}>
                <strong>
                  {yearLabel(l.y[0])} → {yearLabel(l.y[1])} 年：{l.from} → {l.to}
                </strong>
                <span>
                  {METHOD[l.m]}
                  {l.w !== null && l.w < 1 && `，${(l.w * 100).toFixed(1)}%`}
                  {l.q && `，信心${QUALITY[l.q]}`}
                </span>
                {l.s.split("；").map((s) =>
                  s.startsWith("https://") ? (
                    <a key={s} href={s}>
                      來源：{new URL(s).hostname}
                    </a>
                  ) : (
                    <small key={s}>{s}</small>
                  ),
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p>2009 至 2026 年間沒有查到里界、名稱或代碼變動。</p>
        )}
        <p className="note">目前沒有逐年里界圖可核對，同名同代碼的里仍可能有未公告的小幅調整。</p>
      </section>
    </main>
  );
}

/** 與上層地區的差距（百分點）。 */
function Gap({
  town,
  village,
  year,
  contest,
  meta,
  code,
}: {
  town: Town;
  village: VillageData;
  year: number;
  contest: string;
  meta: Meta;
  code: string;
}) {
  const row = rowOf(village, year, contest);
  const areas = town.areas[year]?.[contest];
  const why = nature(village.years[year], contest);
  const label: Record<Level, string | undefined> = {
    town: meta.areas[code.slice(0, 8)],
    county: meta.areas[code.slice(0, 5)],
    nation: "全國",
  };
  const parties = row
    ? Object.keys(row[4])
        .map(Number)
        .sort((a, b) => pctOf(row, b) - pctOf(row, a))
        .slice(0, 5)
    : [];
  return (
    <section>
      <h3>
        {yearLabel(year)} 年{CONTESTS[contest]}：與上層地區的差距
      </h3>
      {row && areas ? (
        <>
          <Scroll label="與上層地區的差距">
            <table>
              <thead>
                <tr>
                  <th scope="col">項目</th>
                  <th scope="col">{village.name}</th>
                  {LEVELS.map(([l, t]) => (
                    <th key={l} scope="col">
                      比{label[l] ?? t}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th scope="row">投票率</th>
                  <td className="n">{turnoutOf(row).toFixed(1)}%</td>
                  {LEVELS.map(([l]) => {
                    const up = areas[l];
                    return (
                      <td key={l} className="n">
                        {up ? signed(turnoutOf(row) - turnoutOf(up)) : "—"}
                      </td>
                    );
                  })}
                </tr>
                {parties.map((p) => (
                  <tr key={p}>
                    <th scope="row">
                      <i className="swatch" style={{ background: partyColor(p) }} />
                      {partyShort(p, town.parties)}
                    </th>
                    <td className="n">{pctOf(row, p).toFixed(1)}%</td>
                    {LEVELS.map(([l]) => {
                      const up = areas[l];
                      return (
                        <td key={l} className="n">
                          {up ? signed(pctOf(row, p) - pctOf(up, p)) : "—"}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </Scroll>
          <p className="note">
            {why && `${village.name}：${why}。`}差距單位是百分點。
            {contest !== "president" &&
              contest !== "ly_party" &&
              "各地候選人不同，縣市與全國是同黨候選人合計；有些地方該黨沒有提名。"}
          </p>
        </>
      ) : (
        <p className="reason">{why || "沒有資料"}</p>
      )}
    </section>
  );
}

/** 同日不同選舉的得票率差。 */
function Ballots({ town, village, year }: { town: Town; village: VillageData; year: number }) {
  const kinds = Object.keys(CONTESTS).filter((c) => rowOf(village, year, c));
  const [base, ...rest] = kinds;
  const first = base ? rowOf(village, year, base) : null;
  if (!base || !first || !rest.length) return null;
  const best = (p: number) =>
    Math.max(...kinds.map((k) => pctOf(rowOf(village, year, k) as NonNullable<typeof first>, p)));
  const parties = [
    ...new Set(kinds.flatMap((k) => Object.keys(rowOf(village, year, k)?.[4] ?? {}))),
  ]
    .map(Number)
    .sort((a, b) => best(b) - best(a))
    .slice(0, 5);
  const why = nature(village.years[year], base);
  return (
    <section>
      <h3>{yearLabel(year)} 年同日選舉的得票率差</h3>
      <Scroll label="同日選舉的得票率差">
        <table>
          <thead>
            <tr>
              <th scope="col">政黨</th>
              {kinds.map((k) => (
                <th key={k} scope="col">
                  {CONTESTS[k]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {parties.map((p) => (
              <tr key={p}>
                <th scope="row">
                  <i className="swatch" style={{ background: partyColor(p) }} />
                  {partyShort(p, town.parties)}
                </th>
                {kinds.map((k) => {
                  const row = rowOf(village, year, k);
                  if (!row || !ran(town, year, k, p))
                    return (
                      <td key={k} className="n">
                        未參選
                      </td>
                    );
                  const value = pctOf(row, p);
                  return (
                    <td key={k} className="n">
                      {value.toFixed(1)}%
                      {k !== base && ran(town, year, base, p) && (
                        <small>{signed(value - pctOf(first, p))}</small>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </Scroll>
      <p className="note">
        {why && `${village.name}：${why}。`}小字是與「{CONTESTS[base]}
        」相差的百分點。這只比較各項選舉的總結果，無法得知多少人把票投給不同政黨。
      </p>
    </section>
  );
}
