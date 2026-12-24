import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { CompareTable, ProfileLinks } from "./Compare";
import { sideBySide } from "./comparison";
import { Header } from "./Header";
import { isLab } from "./lab";
import type { MapGroup, Paint } from "./MapView";
import {
  breaks,
  type Cell,
  type Contest,
  classOf,
  dateNotes,
  lead,
  METRICS,
  type Metric,
  parseHash,
  partyVotes,
  share,
  type Tally,
  tint,
  toCell,
  toHash,
  turnout,
  type View,
  YEARS,
  yearLabel,
  yearName,
  yearTitle,
} from "./model";
import { Children, REASON, Result, Stations } from "./Panel";
import { focusContent, useTitle } from "./page";
import { type Pane, usePane } from "./pane";
import { partyColor, partyShort } from "./parties";
import { isDraw } from "./plan";
import { isVillage } from "./profile";
import { Search } from "./Search";

const MapView = lazy(() => import("./MapView").then((m) => ({ default: m.MapView })));
const VillagePage = lazy(() => import("./VillagePage").then((m) => ({ default: m.VillagePage })));
const Redraw = lazy(() => import("./Redraw").then((m) => ({ default: m.Redraw })));
const About = lazy(() => import("./About").then((m) => ({ default: m.About })));
const Lab = lazy(() => import("./Lab").then((m) => ({ default: m.Lab })));

const NEUTRAL = "#5b4a8a"; // 投票率用色，避開三個主要政黨色
const NO_DATA = "#c9c9c3";
const LEVELS = [0.4, 0.7, 1];
const MARGINS = [0, 5, 15];
const RAMP = [0.2, 0.4, 0.6, 0.8, 1];
const MAX_RADIUS = 26;

function useView(): [View, (patch: Partial<View>) => void] {
  const [view, setView] = useState(() => parseHash(location.hash));
  useEffect(() => {
    const read = () => setView(parseHash(location.hash));
    addEventListener("hashchange", read);
    return () => removeEventListener("hashchange", read);
  }, []);
  const change = useCallback((patch: Partial<View>) => {
    location.hash = toHash({ ...parseHash(location.hash), ...patch });
  }, []);
  return [view, change];
}

interface Legend {
  title: string;
  items: { color: string; label: string }[];
  note?: string;
}

/** 色階與圓點大小的基準。並排時兩張圖共用，顏色才能直接比較。 */
interface Scale {
  limits: number[];
  biggest: number;
}

const sizeOf = (t: Tally, contest: Contest, view: View, party: number) =>
  view.metric === "votes" ? (partyVotes(t, contest.options).get(party) ?? 0) : t.e;
const measure = (t: Tally, contest: Contest, view: View, party: number) =>
  view.metric === "turnout" ? turnout(t) : share(partyVotes(t, contest.options).get(party) ?? 0, t);
const tallies = (pane: Pane) =>
  Object.values(pane.cells).flatMap((c) => (c.kind === "ok" ? [c.tally] : []));
const needsParty = (metric: Metric) => metric === "share" || metric === "votes";

function scaleOf(panes: Pane[], view: View, party: number): Scale {
  const used = panes.filter((p) => !needsParty(view.metric) || p.ranked.includes(party));
  const each = <T,>(f: (t: Tally, c: Contest) => T) =>
    used.flatMap((p) => tallies(p).map((t) => f(t, p.contest)));
  return {
    limits: breaks(each((t, c) => measure(t, c, view, party))),
    biggest: Math.max(1, ...each((t, c) => sizeOf(t, c, view, party))),
  };
}

/** 依指標決定每個地區的顏色、圓點大小與圖例。 */
function paintAreas(
  { cells, names, contest, meta, ranked }: Pane,
  view: View,
  party: number,
  { limits, biggest }: Scale,
  parties: Record<string, string>,
): { paint: Record<string, Paint>; legend: Legend } {
  const of = (t: Tally) => partyVotes(t, contest.options).get(party) ?? 0;
  const partyName = partyShort(party, parties);
  const value = (t: Tally) => measure(t, contest, view, party);
  const hue = view.metric === "turnout" ? NEUTRAL : partyColor(party);
  const ramp = (i: number) => tint(hue, RAMP[limits.length > 1 ? i : 2] ?? 1);
  const size = (t: Tally) => sizeOf(t, contest, view, party);
  const useDots = view.dots || view.metric === "votes";
  const absent = needsParty(view.metric) && ranked.length > 0 && !ranked.includes(party);

  const paint: Record<string, Paint> = {};
  const seen = new Set<number>();
  for (const [code, cell] of Object.entries(cells)) {
    const name = names[code] ?? code;
    if (cell.kind !== "ok" || absent) {
      const why = cell.kind === "ok" ? `${partyName}未參選` : REASON[cell.kind];
      paint[code] = {
        color: NO_DATA,
        radius: null,
        label: name,
        detail: `${name}：${why}`,
        weight: 0,
      };
      continue;
    }
    const t = cell.tally;
    const l = lead(t, contest.options);
    if (l.party !== null) seen.add(l.party);
    const leader = l.party === null ? "同票" : partyShort(l.party, meta.parties);
    let color: string;
    let text: string;
    if (view.metric === "leader") {
      color =
        l.party === null
          ? NO_DATA
          : tint(partyColor(l.party), LEVELS[classOf(l.margin, MARGINS)] ?? 1);
      text = l.party === null ? leader : `${leader} 領先 ${l.margin.toFixed(1)} 個百分點`;
    } else if (view.metric === "votes") {
      color = partyColor(party);
      text = `${partyName} ${of(t).toLocaleString("zh-TW")} 票`;
    } else {
      color = ramp(classOf(value(t), limits));
      text = `${view.metric === "turnout" ? "投票率" : partyName} ${value(t).toFixed(1)}%`;
    }
    const short = {
      leader: l.party === null ? leader : `${leader} +${l.margin.toFixed(1)}`,
      share: `${value(t).toFixed(1)}%`,
      turnout: `${value(t).toFixed(1)}%`,
      votes: of(t).toLocaleString("zh-TW"),
    }[view.metric];
    paint[code] = {
      color,
      radius: useDots ? Math.sqrt(size(t) / biggest) * MAX_RADIUS : null,
      label: `${name}\n${short}`,
      detail: `${name}：${text}`,
      weight: t.e,
    };
  }

  const dotNote = useDots
    ? `圓點面積代表${view.metric === "votes" ? "得票數" : "選舉人數"}`
    : undefined;
  if (view.metric === "leader") {
    const items = ranked
      .filter((p) => seen.has(p))
      .map((p) => ({
        color: partyColor(p),
        label: partyShort(p, meta.parties),
      }));
    return {
      paint,
      legend: {
        title: "領先政黨",
        items,
        note: [`顏色由淺到深：差距未滿 5、5 至 15、15 個百分點以上`, dotNote]
          .filter(Boolean)
          .join("。"),
      },
    };
  }
  if (view.metric === "votes") {
    return {
      paint,
      legend: {
        title: "得票數",
        items: [{ color: partyColor(party), label: partyName }],
        note: dotNote,
      },
    };
  }
  return {
    paint,
    legend: {
      title: view.metric === "turnout" ? "投票率" : `${partyName}得票率`,
      items: limits.map((b, i) => ({
        color: ramp(i),
        label: i + 1 < limits.length ? `${b}–${limits[i + 1]}%` : `${b}% 以上`,
      })),
      note: [`級距依目前畫面的地區調整`, dotNote].filter(Boolean).join("。"),
    },
  };
}

const pageOf = (hash: string) =>
  /^#about(&|$)/.test(hash)
    ? "about"
    : isLab(hash)
      ? "lab"
      : isDraw(hash)
        ? "draw"
        : isVillage(hash)
          ? "village"
          : "map";

export function App() {
  const [page, setPage] = useState(() => pageOf(location.hash));
  const [visit, setVisit] = useState(0);
  useEffect(() => {
    // 網址由外部改變（連結、上一頁、手動輸入）時重新讀取設定
    const read = () => {
      setPage(pageOf(location.hash));
      setVisit((n) => n + 1);
    };
    addEventListener("hashchange", read);
    return () => removeEventListener("hashchange", read);
  }, []);
  if (page === "map") return <MapPage />;
  return (
    <Suspense fallback={<main className="message">載入中…</main>}>
      {page === "lab" ? (
        <Lab key={visit} />
      ) : page === "draw" ? (
        <Redraw key={visit} />
      ) : page === "about" ? (
        <About />
      ) : (
        <VillagePage />
      )}
    </Suspense>
  );
}

function MapPage() {
  const [view, change] = useView();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  if (error)
    return (
      <main className="message">
        <p>{error}</p>
        <button
          type="button"
          onClick={() => {
            setError("");
            setAttempt(attempt + 1);
          }}
        >
          重新載入
        </button>
      </main>
    );
  return <Explorer key={attempt} view={view} change={change} onError={setError} />;
}

/** 選擇年份與選舉。 */
function Picker({
  id,
  mark,
  pane,
  onYear,
  onContest,
}: {
  id: string;
  mark: string;
  pane: Pane;
  onYear: (year: number) => void;
  onContest: (contest: string) => void;
}) {
  return (
    <>
      <label>
        {mark}年份
        <select
          id={`year${id}`}
          value={pane.meta.year}
          onChange={(e) => onYear(Number(e.target.value))}
        >
          {YEARS.map((y) => (
            <option key={y} value={y}>
              {yearName(y)}
            </option>
          ))}
        </select>
      </label>
      <label>
        {mark}選舉
        <select
          id={`contest${id}`}
          value={pane.contest.id}
          onChange={(e) => onContest(e.target.value)}
        >
          {pane.meta.contests.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
    </>
  );
}

const titleOf = (p: Pane) => `${yearLabel(p.meta.year)} ${p.contest.name}`;

function Explorer({
  view,
  change,
  onError,
}: {
  view: View;
  change: (patch: Partial<View>) => void;
  onError: (m: string) => void;
}) {
  const pane = usePane(view.year, view.contest, view.area, onError);
  const other = usePane(view.year2, view.contest2, view.area, onError);
  const both = Boolean(view.year2);
  if (!pane || (both && !other)) return <main className="message">載入選舉資料中…</main>;
  return (
    <Maps
      panes={both && other ? [pane, other] : [pane]}
      view={view}
      change={change}
      onError={onError}
    />
  );
}

function Maps({
  panes,
  view,
  change,
  onError,
}: {
  panes: [Pane] | [Pane, Pane];
  view: View;
  change: (patch: Partial<View>) => void;
  onError: (m: string) => void;
}) {
  const [pane, other] = panes;
  const { meta, contest, county, town, village, inTown, totals, cells, stations, villageNames } =
    pane;
  const { year } = meta;
  const group = useRef<MapGroup>({ maps: new Set(), busy: false });

  // 兩次選舉的政黨合併成一份選單，依圖 A 的全國得票數排列
  const ranked = [...new Set(panes.flatMap((p) => p.ranked))];
  const party = ranked.includes(view.party) ? view.party : (ranked[0] ?? 0);
  const parties = { ...other?.meta.parties, ...meta.parties };
  const scale = scaleOf(panes, view, party);
  const painted = panes.map((p) => paintAreas(p, view, party, scale, parties));
  const items = new Map(painted.flatMap((p) => p.legend.items.map((i) => [i.label, i])));
  const legend = { ...(painted[0] as { legend: Legend }).legend, items: [...items.values()] };

  const current: Cell | undefined = village
    ? cells[village]
    : totals && toCell(contest.id, totals[town || county || "00000"]);
  const drawn = new Set(pane.shapes?.features.map((f) => f.properties.code));
  const children = Object.entries(cells).map(([code, cell]) => ({
    code,
    name: pane.names[code] ?? code,
    cell,
    hasShape: !pane.shapes || drawn.has(code),
  }));
  const mine = village ? stations.filter((s) => s.g.includes(village)) : [];
  const mergedHere = village ? [] : stations.filter((s) => s.m);
  // 並排時可能選到只存在於圖 B 那一年的村里
  const chosen = village || other?.village || "";

  const crumbs = [
    { code: "", name: "全國" },
    ...[county, town, chosen].filter(Boolean).map((code) => ({
      code,
      name: meta.areas[code] ?? villageNames[code] ?? other?.villageNames[code] ?? code,
    })),
  ];
  const go = (area: string) => change({ area });
  useTitle(`${crumbs.at(-1)?.name} ${panes.map(titleOf).join(" 與 ")}｜台灣選舉地圖`);

  // 從表格點進下一層時，原本的按鈕會消失；把焦點接到新標題，鍵盤與報讀器才不會回到頁首
  const lastArea = useRef(view.area);
  const lost = useRef(false);
  useEffect(() => {
    if (lastArea.current !== view.area) {
      lastArea.current = view.area;
      lost.current = true;
    }
    if (lost.current && document.activeElement === document.body) {
      lost.current = false;
      focusContent();
    }
  });

  return (
    <div className="app">
      <Header page="map" subtitle={other ? "並排比較兩次選舉" : yearTitle(year)}>
        <Search meta={meta} onPick={go} onError={onError} />
      </Header>

      <section className="controls" aria-label="選擇選舉與指標">
        <Picker
          id=""
          mark={other ? "圖 A " : ""}
          pane={pane}
          onYear={(y) => change({ year: y })}
          onContest={(c) => change({ contest: c })}
        />
        {other && (
          <Picker
            id="2"
            mark="圖 B "
            pane={other}
            onYear={(y) => change({ year2: y })}
            onContest={(c) => change({ contest2: c })}
          />
        )}
        <label>
          指標
          <select
            id="metric"
            value={view.metric}
            onChange={(e) => change({ metric: e.target.value as Metric })}
          >
            {Object.entries(METRICS).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        </label>
        {needsParty(view.metric) && (
          <label>
            政黨
            <select
              id="party"
              value={party}
              onChange={(e) => change({ party: Number(e.target.value) })}
            >
              {ranked.map((p) => (
                <option key={p} value={p}>
                  {parties[p]}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="check">
          <input
            id="dots"
            type="checkbox"
            checked={view.dots || view.metric === "votes"}
            disabled={view.metric === "votes"}
            onChange={(e) => change({ dots: e.target.checked })}
          />
          以圓點大小表示人數
        </label>
        <label className="check">
          <input
            id="compare"
            type="checkbox"
            checked={Boolean(other)}
            onChange={(e) =>
              change(
                e.target.checked
                  ? sideBySide(year, contest.id)
                  : { year: view.year2, contest: view.contest2, year2: 0, contest2: "" },
              )
            }
          />
          並排比較
        </label>
      </section>

      <main>
        <div className="stage">
          <div className={other ? "maps two" : "maps"}>
            {panes.map((p, i) => (
              <div className="map-slot" key={`${other ? "two" : "one"}${i}`}>
                {other && (
                  <p className="map-title">
                    圖 {i ? "B" : "A"}　{titleOf(p)}
                  </p>
                )}
                <Suspense fallback={<div className="map loading">載入地圖中…</div>}>
                  <MapView
                    title={`${other ? `圖 ${i ? "B" : "A"}，` : ""}${titleOf(p)}地圖，數字見表格`}
                    base={p.counties}
                    shapes={p.shapes}
                    paint={painted[i]?.paint ?? {}}
                    selected={p.village}
                    showLabels={!inTown}
                    onPick={go}
                    group={other && group.current}
                  />
                </Suspense>
              </div>
            ))}
          </div>
          <div className="legend">
            <strong>{legend.title}</strong>
            {legend.items.map((i) => (
              <span key={i.label}>
                <i className="swatch" style={{ background: i.color }} />
                {i.label}
              </span>
            ))}
            <span>
              <i className="swatch" style={{ background: NO_DATA }} />
              不顯示或無資料
            </span>
            {legend.note && <small>{legend.note}</small>}
            {panes
              .filter((p) => p.outlineOnly)
              .map((p) => (
                <small key={p.meta.year}>
                  {yearLabel(p.meta.year)} 年之後這一區的里界全面重編，沒有當年的里圖形，請看表格。
                </small>
              ))}
            {other && inTown && (
              <small>兩張圖各自顯示當年村里的實際開票；下方表格才有換算到同一範圍的比較。</small>
            )}
          </div>
        </div>

        <aside>
          <nav aria-label="目前位置">
            {crumbs.map((c, i) =>
              i + 1 < crumbs.length ? (
                <button key={c.code} type="button" onClick={() => go(c.code)}>
                  {c.name}
                </button>
              ) : (
                <h2 key={c.code}>{c.name}</h2>
              ),
            )}
          </nav>
          {chosen && (
            <ProfileLinks
              year={village ? year : (other?.meta.year ?? year)}
              code={chosen}
              onError={onError}
            />
          )}
          {village && panes.some((p) => p.meta.unsure.includes(village)) && (
            <p className="note">
              這個里的邊界和 2021
              年的界圖明顯不同，但查不到調整紀錄，地圖上的範圍可能不是投票當時的範圍。
            </p>
          )}
          {other ? (
            <CompareTable
              panes={[pane, other]}
              metric={view.metric}
              party={party}
              parties={parties}
              selected={chosen}
              onPick={go}
              onError={onError}
            />
          ) : (
            <>
              {current ? (
                <Result cell={current} contest={contest} meta={meta} nation={!county} />
              ) : (
                <p>載入中…</p>
              )}
              {contest.scope !== "nation" &&
                !(contest.scope === "county" && county) &&
                !village && (
                  <p className="note">
                    地圖與表格把同一政黨在各選舉區的得票合計，無黨籍也合為一類，不代表當選席次。
                  </p>
                )}
              {village ? (
                <Stations
                  title="投票所"
                  stations={mine}
                  contest={contest}
                  meta={meta}
                  names={villageNames}
                />
              ) : (
                <Children
                  items={children}
                  title={inTown ? "各村里" : county ? "各鄉鎮市區" : "各縣市"}
                  contest={contest}
                  meta={meta}
                  selected={village}
                  onPick={go}
                />
              )}
              {mergedHere.length > 0 && (
                <Stations
                  title="合併多個村里的投票所"
                  stations={mergedHere}
                  contest={contest}
                  meta={meta}
                  names={villageNames}
                />
              )}
            </>
          )}
          {panes.flatMap((p) =>
            dateNotes(p.meta, p.contest, county).map((note) => (
              <p key={`${p.meta.year}${note}`} className="note">
                {note}
              </p>
            )),
          )}
        </aside>
      </main>

      <footer>
        得票：中央選舉委員會<a href="https://data.gov.tw/dataset/13119">選舉資料庫</a>
        ，依政府資料開放授權條款第 1 版使用。界線：內政部國土測繪中心
        <a href="https://data.gov.tw/dataset/7438">村里界圖</a>
        2026 年版，由本網站簡化；2024 年以前的村里是還原的，不是當年的官方界線。
      </footer>
    </div>
  );
}
